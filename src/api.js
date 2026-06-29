// Клиент к собственному бэкенду (Cloudflare Worker)
export async function callClaude({ system, user, web = false }) {
  const res = await fetch("/api/claude", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ system, user, web }),
  });
  if (!res.ok) {
    const msg = await res.text().catch(() => "");
    throw new Error(`API ${res.status}${msg ? ": " + msg.slice(0, 200) : ""}`);
  }
  const data = await res.json();
  // Сервер возвращает «сырой» ответ Anthropic Messages API — берём текстовые блоки.
  return (data.content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}
