// Cloudflare Pages Function: OpenAI TTS API Proxy (Mainland Version)
// Uses CloseAI proxy for OpenAI-compatible TTS (tts-1 model)

export async function onRequestPost(context) {
    try {
        const { request, env } = context;
        const body = await request.json();

        const apiKey = env.GOOGLE_TTS_API_KEY || env.GEMINI_API_KEY;

        if (!apiKey) {
            return new Response(JSON.stringify({ error: 'TTS API key not configured' }), {
                status: 500,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        // Support both old format { text } and new OpenAI format { model, input, voice }
        const inputText = body.input || body.text;
        if (!inputText) {
            return new Response(JSON.stringify({ error: 'No text provided' }), {
                status: 400,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        const targetUrl = env.TTS_API_URL || 'https://api.openai-proxy.org/v1/audio/speech';

        const ttsResponse = await fetch(targetUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
                model: body.model || 'tts-1',
                input: inputText,
                voice: body.voice || 'echo',
                response_format: 'mp3',
                speed: body.speed || 0.9,
            }),
        });

        if (!ttsResponse.ok) {
            const errText = await ttsResponse.text();
            console.error('OpenAI TTS error:', errText);
            return new Response(JSON.stringify({ error: 'TTS generation failed' }), {
                status: 500,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        // Convert MP3 binary to base64 and return as JSON (compatible with old frontend)
        const arrayBuffer = await ttsResponse.arrayBuffer();
        const bytes = new Uint8Array(arrayBuffer);
        let binary = '';
        const step = 8192;
        for (let i = 0; i < bytes.length; i += step) {
            binary += String.fromCharCode(...bytes.subarray(i, i + step));
        }
        const audioBase64 = btoa(binary);

        return new Response(JSON.stringify({ audioContent: audioBase64 }), {
            headers: { 'Content-Type': 'application/json' },
        });

    } catch (error) {
        console.error('TTS proxy error:', error);
        return new Response(JSON.stringify({ error: 'TTS failed' }), { status: 500 });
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
