// Cloudflare Pages Function — Gemini API Proxy
// All Gemini AI calls go through this proxy to protect the API key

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
    const incoming = await request.json();
    const model = String(incoming.model || 'gemini-2.5-flash');

    // Normalize contents
    let contents = incoming.contents;
    if (contents && !Array.isArray(contents)) contents = [contents];
    if (!contents) contents = [{ role: 'user', parts: [{ text: '' }] }];

    contents = contents.map(c => {
      if (c && typeof c === 'object') {
        return { role: c.role || 'user', parts: c.parts || [] };
      }
      return { role: 'user', parts: [{ text: String(c) }] };
    });

    // Build the request 
    const body = { contents };

    // generationConfig
    if (incoming.generationConfig) body.generationConfig = incoming.generationConfig;

    // Pass through common fields
    for (const key of ['safetySettings', 'systemInstruction', 'tools', 'toolConfig']) {
      if (incoming[key] !== undefined) body[key] = incoming[key];
    }

    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) return json({ error: 'Missing GEMINI_API_KEY' }, 500);

    const apiBase = env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com';
    const endpoint = `${apiBase}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${apiKey}`;

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const text = await resp.text();
    return new Response(text, {
      status: resp.status,
      headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
    });
  } catch (e) {
    return json({ error: String(e) }, 502);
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
