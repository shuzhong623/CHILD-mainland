export async function onRequestPost(context) {
    try {
        const { request, env } = context;
        const { text } = await request.json();
        const apiKey = env.GEMINI_API_KEY;

        if (!text) {
            return new Response(JSON.stringify({ error: "No text provided" }), { status: 400 });
        }

        const prompt = `
你是一名中文表达整理老师。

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
${text}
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
            console.log("JSON解析失败：", rawText);
            return new Response(JSON.stringify({ error: "JSON解析失败" }), { status: 500 });
        }

        return new Response(JSON.stringify({ structure: parsed }), {
            headers: { "Content-Type": "application/json" }
        });

    } catch (error) {
        console.error("结构整理错误：", error);
        return new Response(JSON.stringify({ error: "分析失败" }), { status: 500 });
    }
}
