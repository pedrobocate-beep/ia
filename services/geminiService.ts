
import { GoogleGenAI } from "@google/genai";
import { Message, Role, ImageAttachment } from "../types";

// Interface para o payload de retorno
interface StreamPayload {
  text?: string;
  image?: ImageAttachment;
}

// Função utilitária para pausa (delay)
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export const sendMessageStream = async (
  messages: Message[],
  onChunk: (payload: StreamPayload) => void
) => {
  // Tenta usar a variável de ambiente primeiro. 
  // Se falhar, usa a chave fornecida explicitamente pelo usuário.
  // Atualizada para a nova chave válida.
  const apiKey = process.env.API_KEY || "AIzaSyDs97zWc8qTrrIAYFwkJ5QkSvLnq-nSfgU"; 
  
  if (!apiKey) {
    onChunk({ text: "⚠️ **Configuração Necessária**\n\nA chave de API não foi detectada. Por favor, configure a variável de ambiente ou verifique o código." });
    return;
  }

  const ai = new GoogleGenAI({ apiKey: apiKey });
  
  if (messages.length === 0) return;

  const lastMsg = messages[messages.length - 1];

  // --- LÓGICA DE TEXTO (Chat Padrão & Visão Multimodal) ---
  
  const history = messages.slice(0, -1).map(msg => {
    const parts = [];
    if (msg.image) {
      parts.push({
        inlineData: {
          data: msg.image.data,
          mimeType: msg.image.mimeType
        }
      });
    }
    parts.push({ text: msg.content || " " });
    
    return {
      role: msg.role === Role.USER ? "user" : "model",
      parts: parts
    };
  });

  const lastParts = [];
  if (lastMsg.image) {
    lastParts.push({
      inlineData: {
        data: lastMsg.image.data,
        mimeType: lastMsg.image.mimeType
      }
    });
  }
  lastParts.push({ text: lastMsg.content || "Analise a entrada." });

  try {
    const chat = ai.chats.create({
      model: "gemini-3-flash-preview",
      history: history,
      config: {
        systemInstruction: "Você é PG.ai (Lumina), uma IA avançada em Português do Brasil. Responda com clareza, elegância e precisão técnica quando necessário.",
      }
    });

    // Lógica de Retry para Texto
    let result;
    let attempt = 0;
    const maxRetries = 3;
    let lastError;

    while (attempt < maxRetries) {
      try {
        result = await chat.sendMessageStream({ message: lastParts });
        break; // Sucesso, sai do loop
      } catch (e: any) {
        lastError = e;
        const errStr = e.toString().toLowerCase();
        // Se for erro de cota (429), tenta novamente
        if (errStr.includes('429') || errStr.includes('quota') || errStr.includes('exhausted') || errStr.includes('fetch failed')) {
          console.warn(`Tentativa ${attempt + 1} falhou (Cota/Rede). Retentando em breve...`);
          await delay(2000 * (attempt + 1)); // Espera 2s, 4s, 6s...
          attempt++;
        } else {
          throw e; // Outros erros (400, 403) não adianta retentar imediatamente
        }
      }
    }

    if (!result && lastError) {
      throw lastError;
    }

    if (result) {
      for await (const chunk of result) {
        const text = chunk.text;
        if (text) {
          onChunk({ text: text });
        }
      }
    }
    
  } catch (error: any) {
    console.error("Gemini API Error (Text):", error);
    const errorStr = error.toString().toLowerCase();
    
    if (errorStr.includes('429') || errorStr.includes('quota') || errorStr.includes('exhausted')) {
         onChunk({ text: "⚠️ **Sistema Sobrecarregado**\n\nMuitas conexões simultâneas. Por favor, aguarde alguns segundos e tente novamente." });
    } else if (errorStr.includes('403') || errorStr.includes('permission_denied') || errorStr.includes('key')) {
        onChunk({ text: "⚠️ **Chave de API Bloqueada (403)**\n\nA chave de API fornecida foi rejeitada pelo Google. Verifique se a chave está ativa no Google AI Studio." });
    } else {
        onChunk({ text: `**Erro de Conexão**: ${error.message || "Falha desconhecida"}.` });
    }
  }
};
