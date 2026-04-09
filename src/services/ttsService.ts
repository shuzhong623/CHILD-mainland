// Unified TTS Service (Mainland Version)
// All TTS uses OpenAI TTS (tts-1) via CloseAI proxy
// with caching, simple retry, and MP3 audio playback.

// ==========================================
// Simple retry helper (max 2 attempts, short delays)
// ==========================================
async function retryOnce<T>(fn: () => Promise<T>, delayMs: number = 1500): Promise<T> {
  try {
    return await fn();
  } catch (e: any) {
    const msg = e?.message || '';
    const isRetryable = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
      || msg.includes('500') || msg.includes('502') || msg.includes('503')
      || msg.includes('no audio data') || msg.includes('too-short');
    if (!isRetryable) throw e;
    await new Promise(r => setTimeout(r, delayMs));
    return await fn();
  }
}

// ==========================================
// MP3 Audio Playback (replaces PCM playback)
// ==========================================
let currentHTMLAudio: HTMLAudioElement | null = null;

export function stopPCMAudio() {
  stopSpeaking();
}

export async function playPCMAudio(base64Audio: string): Promise<void> {
  // This now plays MP3 (not PCM) since backend returns MP3 from OpenAI TTS
  return playBase64MP3(base64Audio);
}

// ==========================================
// OpenAI TTS via /api/tts backend proxy
// (replaces Gemini TTS for SNAP, CAMERA modules)
// ==========================================
const ttsCache = new Map<string, string>();
const ttsInFlight = new Map<string, Promise<string | null>>();

function ttsCacheKey(text: string): string {
  return `echo::${text.trim().replace(/\s+/g, ' ').toLowerCase()}`;
}

async function callOpenAITTS(text: string): Promise<string> {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'tts-1',
      input: text,
      voice: 'echo',
      speed: 0.9,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`TTS API HTTP ${res.status}: ${errText.substring(0, 200)}`);
  }

  const data = await res.json();
  const audioData = data?.audioContent;

  if (!audioData || typeof audioData !== 'string') {
    throw new Error('TTS returned no audio data');
  }
  if (audioData.length < 50) {
    throw new Error('TTS returned too-short audio payload');
  }
  return audioData;
}

// Exported as generateGeminiTTS for backward compatibility with existing imports
export async function generateGeminiTTS(text: string): Promise<string | null> {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;

  const key = ttsCacheKey(cleaned);
  const cached = ttsCache.get(key);
  if (cached) return cached;

  // Dedup: if the same text is already being generated, wait for it
  const inflight = ttsInFlight.get(key);
  if (inflight) return inflight;

  const p = retryOnce(() => callOpenAITTS(cleaned), 1500);

  ttsInFlight.set(key, p);
  try {
    const audio = await p;
    if (audio) ttsCache.set(key, audio);
    return audio;
  } catch (e) {
    console.error('OpenAI TTS failed after retry:', e);
    return null;
  } finally {
    ttsInFlight.delete(key);
  }
}

// ==========================================
// Google Cloud TTS replacement (used by CHILD module)
// Now uses OpenAI TTS via /api/tts
// ==========================================
export async function speakText(text: string, rate: number = 0.95): Promise<void> {
  stopSpeaking();

  const cleanText = text
    .replace(/\*{1,3}([^*]*)\*{1,3}/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[\u{1F600}-\u{1F64F}]/gu, '')
    .replace(/[\u{1F300}-\u{1F5FF}]/gu, '')
    .replace(/[\u{1F680}-\u{1F6FF}]/gu, '')
    .replace(/[\u{2600}-\u{26FF}]/gu, '')
    .replace(/[\u{2700}-\u{27BF}]/gu, '')
    .replace(/[\u{1F900}-\u{1F9FF}]/gu, '')
    .replace(/[🛑⚠️⭐🌟🎉👋😋🏎️🌳🏃🎤💪👏📚🏙️😈📸🔍📝🗣️🎬]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanText) return;

  try {
    // Backend expects { text: "..." } or { input: "..." }
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cleanText }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.audioContent) {
        return playBase64MP3(data.audioContent);
      }
    }
  } catch (e) {
    console.warn('TTS API failed, using browser fallback:', e);
  }

  // Fallback: browser SpeechSynthesis
  return new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      const utterance = new SpeechSynthesisUtterance(cleanText);
      utterance.lang = 'en-US';
      utterance.rate = rate;
      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      window.speechSynthesis.speak(utterance);
    } else {
      resolve();
    }
  });
}

function playBase64MP3(base64Audio: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const binaryString = atob(base64Audio);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'audio/mp3' });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.volume = 0.9;
      currentHTMLAudio = audio;
      audio.onended = () => {
        currentHTMLAudio = null;
        URL.revokeObjectURL(url);
        resolve();
      };
      audio.onerror = () => {
        currentHTMLAudio = null;
        URL.revokeObjectURL(url);
        resolve();
      };
      audio.play().catch(() => {
        currentHTMLAudio = null;
        URL.revokeObjectURL(url);
        resolve();
      });
    } catch {
      resolve();
    }
  });
}

export function stopSpeaking() {
  if (currentHTMLAudio) {
    try { currentHTMLAudio.pause(); } catch {}
    currentHTMLAudio = null;
  }
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
}
