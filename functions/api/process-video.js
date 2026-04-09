// Cloudflare Pages Function — Video Processing Proxy (Mainland Version)
// Uses CloseAI proxy for Gemini AI and OpenAI TTS

export async function onRequestPost(context) {
  const { env, request } = context;

  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };

  const json = (obj, status = 200) =>
    new Response(JSON.stringify(obj), {
      status,
      headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
    });

  try {
    const { videoBase64, level } = await request.json();
    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) return json({ error: 'Missing GEMINI_API_KEY' }, 500);

    // --- Prompt: exact copy from original server/index.js ---
    const prompt = `
      Task: Act as an expert English teacher for Chinese students.
      Target Student Level: ${level}
      
      1. Analyze the Chinese video content provided.
      2. Provide a 'narration' script: A natural English retelling/translation of the main events or dialogue in the video.
      3. Provide an 'explanation' script: Educational insights for a tutor to say.
         - The explanation must be different from the narration (do not repeat or paraphrase it).
         - If the video is silent, focus on visual content and inferred context.
         - If Beginner (BEGINNER/ELEMENTARY): Focus on 2-3 key words or simple greetings from the scene.
         - If Advanced (INTERMEDIATE/ADVANCED): Discuss grammar, slang, or cultural nuances related to the video.
      
      Requirement: All output must be in natural, clear English. 
      Avoid special characters or symbols that might disrupt text-to-speech.
      Output MUST be in strict JSON format.
    `;

    // Use CloseAI proxy for Gemini API
    const apiBase = env.GEMINI_API_BASE || 'https://api.openai-proxy.org/google';
    const scriptEndpoint = `${apiBase}/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;
    const scriptResp = await fetch(scriptEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'video/mp4', data: videoBase64 } },
            { text: prompt },
          ],
        }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              narration: { type: 'STRING' },
              explanation: { type: 'STRING' },
            },
            required: ['narration', 'explanation'],
          },
        },
      }),
    });

    if (!scriptResp.ok) {
      const errText = await scriptResp.text();
      return json({ error: `Script generation failed: ${errText}` }, 502);
    }

    const scriptData = await scriptResp.json();
    const scriptText = scriptData.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    let script;
    try {
      script = JSON.parse(scriptText);
    } catch {
      return json({ error: 'Failed to parse script response' }, 500);
    }

    // --- normalizeText + fallback ---
    const normalizeText = (value, fallback) => {
      if (typeof value !== 'string') return fallback;
      const cleaned = value.replace(/\s+/g, ' ').trim();
      return cleaned.length > 0 ? cleaned : fallback;
    };

    const narrationText = normalizeText(
      script?.narration,
      "Here is the video description."
    );
    let explanationText = normalizeText(
      script?.explanation,
      "Let's learn some English from this clip."
    );
    if (
      explanationText.length < 10 ||
      explanationText.toLowerCase() === narrationText.toLowerCase()
    ) {
      explanationText =
        level === 'BEGINNER' || level === 'ELEMENTARY'
          ? "Let's learn a few simple English words and how to use them."
          : "Let's explore key vocabulary, grammar, and cultural notes from this clip.";
    }

    // --- TTS using OpenAI TTS (tts-1) via CloseAI proxy ---
    // Narration: nova (female), Explanation: onyx (male)
    const narrationAudio = await generateAudioOpenAI(env, narrationText, 'echo');
    const explanationAudio = await generateAudioOpenAI(env, explanationText, 'echo');

    return json({
      script: {
        narration: narrationText,
        explanation: explanationText,
      },
      audioUrls: {
        narration: narrationAudio,
        explanation: explanationAudio,
      },
    });
  } catch (e) {
    console.error('Process error:', e);
    return json({ error: String(e) }, 502);
  }
}

// --- Generate audio using OpenAI TTS (tts-1) via CloseAI proxy ---
async function generateAudioOpenAI(env, text, voice = 'nova') {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';

  try {
    const ttsUrl = env.TTS_API_URL || 'https://api.openai-proxy.org/v1/audio/speech';
    const ttsApiKey = env.GOOGLE_TTS_API_KEY || env.GEMINI_API_KEY;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    const resp = await fetch(ttsUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${ttsApiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: 'tts-1',
        input: normalized,
        voice: voice,
        response_format: 'mp3',
      }),
    });

    clearTimeout(timeoutId);

    if (!resp.ok) {
      const errText = await resp.text();
      console.error('OpenAI TTS error:', errText);
      return '';
    }

    // Convert binary MP3 response to base64
    const arrayBuffer = await resp.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    let binary = '';
    const step = 8192;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(binary);
  } catch (e) {
    console.error('TTS generation failed:', e);
    return '';
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
