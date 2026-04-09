export async function onRequestPost(context) {
    try {
        const { request, env } = context;
        const { originalSentence, spokenText } = await request.json();
        const apiKey = env.GEMINI_API_KEY;

        if (!originalSentence || !spokenText) {
            return new Response(JSON.stringify({ error: "Missing parameters" }), { status: 400 });
        }

        const prompt = `
你是一名鼓励型英语口语老师。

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
}
`;

        const apiBase = env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com';
        const response = await fetch(
            `${apiBase}/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: { temperature: 0.2 }
                })
            }
        );

        const data = await response.json();

        if (!data.candidates) {
            console.log("Gemini异常：", data);
            return new Response(JSON.stringify({ error: "评分失败" }), { status: 500 });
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
            console.log("评分JSON解析失败：", rawText);
            return new Response(JSON.stringify({ error: "JSON解析失败" }), { status: 500 });
        }

        if (parsed.score < 20) parsed.score = 20;

        return new Response(JSON.stringify(parsed), {
            headers: { "Content-Type": "application/json" }
        });

    } catch (error) {
        console.error("评分错误：", error);
        return new Response(JSON.stringify({ error: "评分失败" }), { status: 500 });
    }
}
