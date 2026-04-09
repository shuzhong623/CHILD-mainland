export async function onRequestPost(context) {
    try {
        const { request, env } = context;
        const { correctedText } = await request.json();
        const apiKey = env.GEMINI_API_KEY;

        if (!correctedText) {
            return new Response(JSON.stringify({ error: "No text provided" }), { status: 400 });
        }

        const prompt = `
请把下面内容改写成简单自然的英语口语。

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
${correctedText}
`;

        const apiBase = env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com';
        const response = await fetch(
            `${apiBase}/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: { temperature: 0.1 }
                })
            }
        );

        const data = await response.json();

        if (!data.candidates) {
            console.log("Gemini异常：", data);
            return new Response(JSON.stringify({ error: "Gemini failed" }), { status: 500 });
        }

        const rawText = data.candidates[0].content.parts[0].text;

        let parsed;
        try {
            const firstBrace = rawText.indexOf('{');
            const lastBrace = rawText.lastIndexOf('}');
            if (firstBrace === -1 || lastBrace === -1) {
                throw new Error("JSON 格式错误");
            }
            const cleanJSON = rawText.substring(firstBrace, lastBrace + 1);
            parsed = JSON.parse(cleanJSON);
        } catch (e) {
            console.log("英文JSON解析失败：", rawText);
            return new Response(JSON.stringify({ error: "JSON解析失败" }), { status: 500 });
        }

        return new Response(JSON.stringify({ sentences: parsed.sentences }), {
            headers: { "Content-Type": "application/json" }
        });

    } catch (error) {
        console.error("英文生成错误：", error);
        return new Response(JSON.stringify({ error: "English generation failed" }), { status: 500 });
    }
}
