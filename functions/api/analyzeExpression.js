export async function onRequestPost(context) {
    try {
        const { request, env } = context;
        const { text } = await request.json();
        const apiKey = env.GEMINI_API_KEY;

        if (!text) {
            return new Response(JSON.stringify({ error: "No text provided" }), { status: 400 });
        }

        const prompt = `
你是一名中文表达整理老师和出色的中英翻译专家。

要求：
1. 请对用户输入的语音识别结果原文进行语义连贯的断句和语法润色，并形成正常、合乎逻辑的中文表达。
2. 当原始表达出现明显由于“语音识别错误”造成的语句不通顺或常识错误时（如“今天我沙发吗”明显是想说“今天我可以窝在沙发上吗”等），你必须主动加以推测干涉，将其修正为合理、通顺的日常交流表达。
3. 如果输入语句本身已经合理，只需稍微润色，不要加入冗余信息。
4. 把整理后的中文翻译成简单自然的英语口语（要求句子不要太长，按自然语境分段）。

输出严格遵循以下 JSON 格式：

{
  "修改后完整表达": "中文润色修正结果",
  "sentences": [
    "英文翻译句子1",
    "英文翻译句子2"
  ]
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
