// Cloudflare Worker: статика SPA + прокси к Anthropic Messages API.
// Ключ берётся из env.ANTHROPIC_API_KEY (секрет Worker), в клиент не попадает.

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-sonnet-4-6"; // при необходимости вынесите в env
const MAX_TOKENS = 1024;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/claude") {
      return handleClaude(request, env);
    }

    // Всё остальное — статические ассеты собранного фронтенда (SPA-фолбэк в wrangler.toml).
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  },
};

async function handleClaude(request, env) {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!env.ANTHROPIC_API_KEY) return json({ error: "ANTHROPIC_API_KEY is not configured" }, 500);

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const { system, user, web } = payload || {};
  if (typeof user !== "string" || !user.trim()) {
    return json({ error: "Field 'user' (string) is required" }, 400);
  }

  const body = {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    messages: [{ role: "user", content: user }],
  };
  if (typeof system === "string" && system) body.system = system;
  // Серверный веб-поиск Anthropic. Если в вашем аккаунте инструмент требует beta-заголовок,
  // добавьте 'anthropic-beta' в headers ниже.
  if (web) body.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }];

  const upstream = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });

  // Пробрасываем тело и статус как есть — клиент сам разберёт content[].
  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { "content-type": "application/json" },
  });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json" },
  });
}
