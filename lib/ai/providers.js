import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { AiError } from "@/convex/lib/ai/errors.js";
import { validateProviderRequest, validateProviderResponse } from "@/convex/lib/ai/providers/contract.js";
import { postJson } from "@/convex/lib/ai/providers/http.js";

const GEMINI_TYPE = {
  object: Type.OBJECT,
  array: Type.ARRAY,
  string: Type.STRING,
  number: Type.NUMBER,
  integer: Type.INTEGER,
  boolean: Type.BOOLEAN,
};

function toGeminiSchema(schema) {
  if (!schema || typeof schema !== "object") return undefined;
  const type = GEMINI_TYPE[schema.type];
  if (!type) return undefined;
  const result = { type };
  if (typeof schema.description === "string") result.description = schema.description;
  if (Array.isArray(schema.enum)) result.enum = schema.enum.filter((item) => typeof item === "string");
  if (type === Type.OBJECT) {
    const entries = Object.entries(schema.properties ?? {})
      .map(([key, value]) => [key, toGeminiSchema(value)])
      .filter(([, value]) => value !== undefined);
    if (entries.length > 0) result.properties = Object.fromEntries(entries);
    if (Array.isArray(schema.required) && schema.required.length > 0) result.required = schema.required;
  }
  if (type === Type.ARRAY) {
    const items = toGeminiSchema(schema.items);
    if (items) result.items = items;
  }
  return result;
}

function toGeminiContents(messages) {
  const contents = [];
  for (const message of messages) {
    if (message.role === "tool") {
      const previous = contents.at(-1);
      const part = {
        functionResponse: {
          name: message.name,
          response: { content: message.content },
        },
      };
      if (previous?.role === "user" && previous.parts.some((p) => p.functionResponse)) {
        previous.parts.push(part);
      } else {
        contents.push({ role: "user", parts: [part] });
      }
      continue;
    }

    const parts = [];
    if (message.content) parts.push({ text: message.content });
    for (const call of message.toolCalls ?? []) {
      parts.push({ functionCall: { name: call.name, args: call.arguments } });
    }
    if (parts.length) {
      contents.push({ role: message.role === "assistant" ? "model" : "user", parts });
    }
  }
  return contents;
}

function mapGeminiError(error) {
  if (error instanceof AiError) return error;
  const status = error?.status ?? error?.httpStatusCode;
  const msg = String(error?.message || "");
  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
    return new AiError("config", `Clé Gemini refusée ou invalide (${status || "auth"}).`, { retryable: false, cause: error });
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    return new AiError("quota", "Quota Gemini dépassé pour ce modèle. Réessayez plus tard ou changez de modèle.", { retryable: false, cause: error });
  }
  if (status === 404 || /NOT_FOUND/i.test(msg)) {
    return new AiError("config", `Modèle Gemini introuvable : ${msg.slice(0, 120)}`, { retryable: false, cause: error });
  }
  if (/abort|timeout/i.test(msg)) {
    return new AiError("timeout", "Délai d'attente Gemini dépassé.", { cause: error });
  }
  return new AiError("unavailable", `Erreur Gemini : ${msg.slice(0, 160) || "service indisponible"}`, { cause: error });
}

function createSdkGeminiProvider(route, env = process.env) {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new AiError("config", "GEMINI_API_KEY n'est pas défini.", { retryable: false });

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const thinkingLevel =
    route.thinkingLevel === "LOW"
      ? ThinkingLevel.LOW
      : route.thinkingLevel === "XHIGH"
        ? ThinkingLevel.XHIGH
        : ThinkingLevel.HIGH;

  return {
    name: "gemini",
    model: route.model,
    async generate(rawRequest) {
      let request;
      try {
        request = validateProviderRequest(rawRequest);
      } catch (error) {
        throw new AiError("validation", error.message, { retryable: false });
      }

      const config = {
        systemInstruction: request.system,
        maxOutputTokens: route.maxOutputTokens,
        thinkingConfig: { thinkingLevel },
      };

      if (request.tools?.length) {
        config.tools = [
          {
            functionDeclarations: request.tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              parameters: toGeminiSchema(tool.parameters),
            })),
          },
        ];
      } else if (request.jsonSchema) {
        config.responseMimeType = "application/json";
        config.responseSchema = toGeminiSchema(request.jsonSchema);
      }

      let response;
      try {
        response = await ai.models.generateContent({
          model: route.model,
          contents: toGeminiContents(request.messages),
          config,
        });
      } catch (error) {
        throw mapGeminiError(error);
      }

      const candidate = response?.candidates?.[0];
      const parts = candidate?.content?.parts ?? [];
      const text = response?.text ?? parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("");
      const toolCalls = parts.flatMap((part, index) => {
        const call = part.functionCall;
        if (!call || typeof call.name !== "string" || !call.args || typeof call.args !== "object") return [];
        return [{ id: `${call.name}-${index}`, name: call.name, arguments: call.args }];
      });

      if (!text && toolCalls.length === 0) {
        throw new AiError("bad_response", "Réponse Gemini vide.");
      }

      return validateProviderResponse({
        text,
        toolCalls,
        truncated: candidate?.finishReason === "MAX_TOKENS",
        usage: {
          promptTokens: response?.usageMetadata?.promptTokenCount ?? null,
          completionTokens: response?.usageMetadata?.candidatesTokenCount ?? null,
        },
      });
    },
  };
}

function createOpenAiProvider(route, env = process.env) {
  const apiKey = env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new AiError("config", "OPENAI_API_KEY n'est pas défini.", { retryable: false });
  const baseUrl = (env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const timeoutMs = Number(env.AI_TIMEOUT_MS || 120_000);

  return {
    name: "openai",
    model: route.model,
    async generate(rawRequest) {
      let request;
      try {
        request = validateProviderRequest(rawRequest);
      } catch (error) {
        throw new AiError("validation", error.message, { retryable: false });
      }

      const body = {
        model: route.model,
        messages: [
          { role: "system", content: request.system },
          ...request.messages.map((message) => ({
            role: message.role,
            content: message.content ?? "",
            ...(message.toolCalls
              ? {
                  tool_calls: message.toolCalls.map((call) => ({
                    id: call.id,
                    type: "function",
                    function: { name: call.name, arguments: JSON.stringify(call.arguments) },
                  })),
                }
              : {}),
            ...(message.toolCallId ? { tool_call_id: message.toolCallId, name: message.name } : {}),
          })),
        ],
        max_tokens: route.maxOutputTokens,
        ...(request.tools?.length
          ? {
              tools: request.tools.map((tool) => ({
                type: "function",
                function: { name: tool.name, description: tool.description, parameters: tool.parameters },
              })),
              tool_choice: "auto",
            }
          : request.jsonSchema
            ? { response_format: { type: "json_object" } }
            : {}),
      };

      const data = await postJson(`${baseUrl}/chat/completions`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        body,
        timeoutMs,
        signal: rawRequest.signal,
      });

      const choice = data?.choices?.[0];
      const content = choice?.message?.content;
      const toolCalls = choice?.message?.tool_calls ?? [];
      if (typeof content !== "string" && toolCalls.length === 0) {
        throw new AiError("bad_response", "Réponse OpenAI sans contenu.");
      }

      return validateProviderResponse({
        text: content ?? "",
        toolCalls: toolCalls.map((call) => {
          let args;
          try {
            args = JSON.parse(call.function.arguments);
          } catch {
            throw new AiError("bad_response", "Arguments d'outil JSON OpenAI invalides.");
          }
          return { id: call.id, name: call.function.name, arguments: args };
        }),
        truncated: choice?.finish_reason === "length",
        usage: {
          promptTokens: data?.usage?.prompt_tokens ?? null,
          completionTokens: data?.usage?.completion_tokens ?? null,
        },
      });
    },
  };
}

export function createRoutedProvider(route, env = process.env) {
  if (route.provider === "gemini") return createSdkGeminiProvider(route, env);
  if (route.provider === "openai") return createOpenAiProvider(route, env);
  throw new AiError("config", `Fournisseur non pris en charge : ${route.provider}`, { retryable: false });
}
