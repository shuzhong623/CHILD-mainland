// Unified Gemini API Service
// All Gemini calls go through Cloudflare Functions proxy

const API_BASE = '/api';

function extractJSON(text: string): string {
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  const firstBracket = text.indexOf('[');
  const lastBracket = text.lastIndexOf(']');

  // Try object first
  if (firstBrace !== -1 && lastBrace !== -1) {
    // Check if array wraps the object
    if (firstBracket !== -1 && firstBracket < firstBrace && lastBracket > lastBrace) {
      return text.substring(firstBracket, lastBracket + 1);
    }
    return text.substring(firstBrace, lastBrace + 1);
  }
  // Try array
  if (firstBracket !== -1 && lastBracket !== -1) {
    return text.substring(firstBracket, lastBracket + 1);
  }
  throw new Error('No JSON found in response');
}

async function callGemini(body: any): Promise<any> {
  const res = await fetch(`${API_BASE}/gemini`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error ${res.status}: ${errText}`);
  }
  return res.json();
}

function getTextFromResponse(data: any): string {
  return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

// ============================================
// Child Language Module APIs
// ============================================

export async function analyzeExpression(text: string): Promise<{ '修改后完整表达': string }> {
  const prompt = `你是一名中文表达整理老师。

要求：
1. 不删除任何事实信息
2. 不新增内容
3. 只做断句和语法润色
4. 保留时间、人物、事件

输出 JSON：

{
  "修改后完整表达": ""
}

内容：
${text}`;

  const data = await callGemini({
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.2 },
  });

  const rawText = getTextFromResponse(data);
  const cleanJSON = extractJSON(rawText);
  return JSON.parse(cleanJSON);
}

export async function generateEnglish(correctedText: string): Promise<string[]> {
  const prompt = `请把下面内容改写成简单自然的英语口语。

要求：
1. 不删除任何事实
2. 句子不要太长
3. 按自然语义分句
4. 输出 JSON：

{
  "sentences": [
    "句子1",
    "句子2"
  ]
}

内容：
${correctedText}`;

  const data = await callGemini({
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.1 },
  });

  const rawText = getTextFromResponse(data);
  const cleanJSON = extractJSON(rawText);
  const parsed = JSON.parse(cleanJSON);
  return parsed.sentences || [];
}

export async function scoreReading(originalSentence: string, spokenText: string): Promise<{ score: number; feedback: string }> {
  const prompt = `你是一名鼓励型英语口语老师。

原句：
"${originalSentence}"

学生跟读识别：
"${spokenText}"

评分规则（偏鼓励）：

- 意思基本一致：85-100
- 少量错误：75-89
- 多处错误但能听懂：60-79
- 错误较多：40-59
- 差异大：20-39

要求：
1. 不要给低于20分
2. 多鼓励
3. 用一句中文反馈

输出 JSON：

{
  "score": 数字,
  "feedback": "简短鼓励反馈"
}`;

  const data = await callGemini({
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.2 },
  });

  const rawText = getTextFromResponse(data);
  const cleanJSON = extractJSON(rawText);
  const parsed = JSON.parse(cleanJSON);
  if (parsed.score < 20) parsed.score = 20;
  return parsed;
}

// ============================================
// AI Camera Tutor Module APIs
// ============================================

export interface SceneData {
  objects: string[];
  actions: string[];
  location: string;
  description: string;
  timestamp: number;
}

export async function analyzeImage(base64Image: string): Promise<SceneData> {
  try {
    const data = await callGemini({
      model: 'gemini-2.5-flash',
      contents: [{
        role: 'user',
        parts: [
          {
            text: `Analyze this image and return a JSON object with these fields:
- objects: array of main objects visible (simple English words)
- actions: array of actions happening (e.g., "holding", "sitting", "walking")
- location: best guess of location (e.g., "kitchen", "park", "classroom")
- description: one sentence describing the scene

Return ONLY valid JSON, no markdown formatting, no code blocks.
Example: {"objects":["apple","table"],"actions":["holding"],"location":"kitchen","description":"A person holding an apple at a kitchen table"}`,
          },
          {
            inlineData: { mimeType: 'image/jpeg', data: base64Image },
          },
        ],
      }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 256 },
    });

    const text = getTextFromResponse(data);
    const cleanText = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const parsed = JSON.parse(cleanText);

    return {
      objects: parsed.objects || [],
      actions: parsed.actions || [],
      location: parsed.location || 'unknown',
      description: parsed.description || '',
      timestamp: Date.now(),
    };
  } catch {
    return { objects: [], actions: [], location: 'unknown', description: '', timestamp: Date.now() };
  }
}

export type LearningMode = 'toddler' | 'beginner' | 'primary' | 'intermediate' | 'devil';

export async function generateCameraTutorResponse(
  userMessage: string,
  scene: SceneData,
  mode: LearningMode,
  isProactive: boolean = false,
  currentImage?: string
): Promise<string> {
  const modeConfigs: Record<LearningMode, { title: string; ageRange: string; maxTokens: number; lengthInstruction: string }> = {
    toddler: { title: 'Baby Steps', ageRange: '2-4', maxTokens: 150, lengthInstruction: 'Maximum response length: 1-2 very short sentences.' },
    beginner: { title: 'Little Explorer', ageRange: '4-6', maxTokens: 150, lengthInstruction: 'Maximum response length: 1-2 short sentences.' },
    primary: { title: 'Rising Star', ageRange: '6-9', maxTokens: 400, lengthInstruction: 'You may respond with 3-5 sentences.' },
    intermediate: { title: 'Word Warrior', ageRange: '9-12', maxTokens: 600, lengthInstruction: 'You may give longer, detailed responses.' },
    devil: { title: 'Grammar Devil', ageRange: '10+', maxTokens: 600, lengthInstruction: 'Give thorough, detailed corrections and explanations.' },
  };

  const config = modeConfigs[mode];
  const sceneContext = scene.objects.length > 0
    ? `\n[Current Scene] Objects: ${scene.objects.join(', ')}. Actions: ${scene.actions.join(', ')}. Location: ${scene.location}. Scene: ${scene.description}`
    : '\n[No camera scene available yet]';

  const systemInstruction = `You are a fun, friendly AI English tutor for Chinese children.

IMPORTANT CONTEXT:
You are an AI English tutor that can see the user's camera feed.${sceneContext}

${isProactive ? 'The user has been silent. Ask an engaging question about what you see in the camera.' : ''}

CRITICAL Rules:
- You MUST understand Chinese (中文). Students are Chinese children learning English.
- ALWAYS reply in English. NEVER add Chinese translation unless explicitly asked.
- When writing Chinese, MUST use Simplified Chinese (简体中文), NEVER include Pinyin.
- Answer DIRECTLY and PRECISELY. Be concise.
- If a camera image is attached, base your answer on what you actually see.
- Keep responses appropriate for ${config.ageRange} year olds.
- ${config.lengthInstruction}
- Be encouraging and supportive.`;

  const contents: any[] = [];
  if (userMessage) {
    const userParts: any[] = [{ text: userMessage }];
    if (currentImage) {
      userParts.push({ inlineData: { mimeType: 'image/jpeg', data: currentImage } });
    }
    contents.push({ role: 'user', parts: userParts });
  } else if (isProactive) {
    contents.push({ role: 'user', parts: [{ text: '[User is looking at the camera but not speaking. Start a conversation about what you see.]' }] });
  }

  try {
    const data = await callGemini({
      model: 'gemini-2.5-flash',
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
      generationConfig: { temperature: 0.8, maxOutputTokens: config.maxTokens, topP: 0.9 },
    });

    return getTextFromResponse(data) || "I'm looking at what you're showing me! Can you tell me about it?";
  } catch {
    return "Oops! Let me look again. Can you show me what you have? 👀";
  }
}

export async function transcribeAudio(base64Audio: string): Promise<{ text: string; pronunciation?: { score: number; feedback: string } }> {
  try {
    const prompt = `Listen to this audio carefully and respond in JSON format ONLY:
{
  "text": "<exact transcription of what was said>",
  "score": <pronunciation score 0-100>,
  "feedback": "<brief pronunciation feedback in English>"
}

Scoring guide:
- 90-100: Excellent, near-native pronunciation
- 70-89: Good, clearly understandable with minor issues
- 50-69: Fair, understandable but noticeable accent/errors
- 0-49: Needs improvement

If silent or unclear, output: {"text": "...", "score": -1, "feedback": ""}`;

    const data = await callGemini({
      model: 'gemini-2.5-flash',
      contents: [{
        role: 'user',
        parts: [
          { text: prompt },
          { inlineData: { mimeType: 'audio/webm', data: base64Audio } },
        ],
      }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    });

    const rawText = getTextFromResponse(data);
    const parsed = JSON.parse(rawText);
    return {
      text: (parsed.text || '...').trim(),
      pronunciation: parsed.score >= 0 ? { score: parsed.score, feedback: parsed.feedback || '' } : undefined,
    };
  } catch {
    return { text: '...' };
  }
}

// ============================================
// Snap and Learn Module APIs
// ============================================

export type AppMode = 'words' | 'phrases' | 'sentences' | 'ispy' | 'write';
export type CEFRLevel = 'A1' | 'A2' | 'B1' | 'B2';
export type SupportLanguage = 'none' | '中文' | '日本語' | 'Español' | 'Français';

export interface LearningItem {
  text: string;
  ipa?: string;
  translation?: string;
  boundingBox?: number[];
}

export async function analyzeImageForLearning(
  imageBase64: string,
  mode: AppMode,
  count: number,
  level: CEFRLevel,
  language: SupportLanguage
): Promise<LearningItem[]> {
  const langPrompt = language === 'none' ? '' : `Provide translations in ${language}.`;

  let systemPrompt = `You are an expert English teacher for kids. Analyze the image and identify ${count} DISTINCT items.
IMPORTANT: Return EXACTLY ${count} items.
Respond in JSON format.
For each item, provide:
- text: The English word, phrase, or sentence.
- boundingBox: [ymin, xmin, ymax, xmax] coordinates (0-1000 scale).
${langPrompt}`;

  if (mode === 'words') {
    systemPrompt += `\nTask: Identify ${count} distinct objects.\nFormat: Single English words.\nInclude 'ipa' field with phonetic transcription.\n${language !== 'none' ? `Include 'translation' field in ${language}.` : ''}`;
  } else if (mode === 'phrases') {
    systemPrompt += `\nTask: Create ${count} short phrases describing parts of the image.\nFormat: 2-5 word phrases.\n${language !== 'none' ? `Include 'translation' field in ${language}.` : ''}`;
  } else if (mode === 'sentences') {
    systemPrompt += `\nTask: Create ${count} full sentences at CEFR level ${level}.\n${language !== 'none' ? `Include 'translation' field in ${language}.` : ''}`;
  }

  const responseSchema = {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties: {
        text: { type: 'STRING' },
        ipa: { type: 'STRING' },
        translation: { type: 'STRING' },
        boundingBox: { type: 'ARRAY', items: { type: 'NUMBER' } },
      },
      required: ['text', 'boundingBox'],
    },
  };

  const data = await callGemini({
    model: 'gemini-2.5-flash',
    contents: [{
      role: 'user',
      parts: [
        { inlineData: { mimeType: 'image/jpeg', data: imageBase64.replace(/^data:[^;]+;base64,/, '') } },
        { text: systemPrompt },
      ],
    }],
    generationConfig: { responseMimeType: 'application/json', responseSchema },
  });

  let text = getTextFromResponse(data) || '[]';
  text = text.replace(/```json\n?|\n?```/g, '').trim();

  try {
    let parsed = JSON.parse(text);
    if (!Array.isArray(parsed) && parsed.items) parsed = parsed.items;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item: any) => ({
      text: String(item.text || ''),
      ipa: item.ipa ? String(item.ipa) : undefined,
      translation: item.translation ? String(item.translation) : undefined,
      boundingBox: Array.isArray(item.boundingBox) ? item.boundingBox : undefined,
    }));
  } catch {
    return [];
  }
}

export async function startISpyGame(imageBase64: string, level: CEFRLevel): Promise<string> {
  const prompt = `We are playing 'I Spy'. I have sent you a photo.
Look at the photo and choose ONE object.
Describe it slightly cryptically at CEFR level ${level}.
Start with "I spy with my little eye...".
Ask the user to guess what it is. Keep it short and fun.`;

  const data = await callGemini({
    model: 'gemini-2.5-flash',
    contents: [{
      role: 'user',
      parts: [
        { inlineData: { mimeType: 'image/jpeg', data: imageBase64.replace(/^data:[^;]+;base64,/, '') } },
        { text: prompt },
      ],
    }],
  });

  return getTextFromResponse(data);
}

export async function playISpyTurn(imageBase64: string, history: { role: string; text: string }[], userGuess: string): Promise<string> {
  let contextStr = 'Game History:\n';
  history.forEach(msg => { contextStr += `${msg.role}: ${msg.text}\n`; });
  contextStr += `User's latest guess: ${userGuess}\n`;
  contextStr += 'Task: Check if the user\'s guess is correct. If correct, congratulate them. If wrong, give a hint. Keep it fun.';

  const data = await callGemini({
    model: 'gemini-2.5-flash',
    contents: [{
      role: 'user',
      parts: [
        { inlineData: { mimeType: 'image/jpeg', data: imageBase64.replace(/^data:[^;]+;base64,/, '') } },
        { text: contextStr },
      ],
    }],
  });

  return getTextFromResponse(data);
}

export async function correctWriting(imageBase64: string, userText: string, level: CEFRLevel): Promise<string> {
  const prompt = `Analyze the image and the user's sentence: "${userText}".
Act as a helpful English teacher at level ${level}.
Provide:
1. Fact Check: Does the sentence accurately describe the photo?
2. Grammar Check: Is it grammatically correct?
Start with a short, encouraging phrase.`;

  const data = await callGemini({
    model: 'gemini-2.5-flash',
    contents: [{
      role: 'user',
      parts: [
        { inlineData: { mimeType: 'image/jpeg', data: imageBase64.replace(/^data:[^;]+;base64,/, '') } },
        { text: prompt },
      ],
    }],
  });

  return getTextFromResponse(data);
}

// ============================================
// Video to English Module APIs
// ============================================

export type UserLevel = 'beginner' | 'elementary' | 'intermediate' | 'advanced';

export async function processVideo(videoBase64: string, level: UserLevel): Promise<{
  script: { narration: string; explanation: string };
  audioUrls: { narration: string; explanation: string };
}> {
  const res = await fetch(`${API_BASE}/process-video`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoBase64, level }),
  });
  if (!res.ok) throw new Error(`Process video failed: ${res.status}`);
  return res.json();
}
