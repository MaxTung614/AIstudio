import { GoogleGenAI } from "@google/genai";

export const analyzeSpriteSheet = async (base64Image: string): Promise<string> => {
  if (!process.env.API_KEY) {
    throw new Error("API Key not found in environment variables.");
  }

  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

  try {
    // Using Gemini 2.5 Flash for fast multimodal analysis
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: {
        parts: [
          {
            inlineData: {
              data: base64Image.split(',')[1], // Remove data:image/png;base64, prefix
              mimeType: 'image/png',
            },
          },
          {
            text: `分析这张精灵图（Sprite Sheet）。
            1. 描述角色的外观（颜色、装备、风格）。
            2. 识别描绘的动作或动画序列（例如：奔跑、攻击、待机）。
            3. 估计艺术风格（例如：像素艺术、矢量、Q版）。
            请用中文回答，保持简洁有趣。`
          },
        ],
      },
    });

    return response.text || "无法生成分析结果。";
  } catch (error) {
    console.error("Gemini API Error:", error);
    throw new Error("精灵图分析失败。");
  }
};