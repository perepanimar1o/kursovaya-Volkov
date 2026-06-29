import React, { useState, useMemo } from "react";
import {
  Sparkles, Search, Microscope, PenLine, Send, Loader2, Check, X,
  ShieldQuestion, ExternalLink, Zap, ChevronRight, Tags, AlertTriangle,
  Newspaper, ArrowRight, Copy
} from "lucide-react";
import { callClaude } from "./api";

function parseJson(text) {
  const clean = text.replace(/```json|```/g, "").trim();
  try { return JSON.parse(clean); } catch { /* ниже — попытка вырезать */ }
  const starts = ["[", "{"].map((c) => clean.indexOf(c)).filter((i) => i >= 0);
  const start = starts.length ? Math.min(...starts) : -1;
  const end = Math.max(clean.lastIndexOf("]"), clean.lastIndexOf("}"));
  if (start >= 0 && end > start) return JSON.parse(clean.slice(start, end + 1));
  throw new SyntaxError("Не удалось разобрать JSON из ответа модели");
}

const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));

const STAGES = [
  { id: "collect", label: "Сбор", icon: Search },
  { id: "analyze", label: "Анализ", icon: Microscope },
  { id: "rewrite", label: "Рерайтинг", icon: PenLine },
  { id: "publish", label: "Публикация", icon: Send },
];

export default function NewsPlatform() {
  const [topic, setTopic] = useState("");
  const [collected, setCollected] = useState([]);          // {id,title,source,url,date,summary,selected}
  const [analysis, setAnalysis] = useState({});            // id -> {category,importance,tone,keyFacts,claims}
  const [verdicts, setVerdicts] = useState({});            // "itemId::idx" -> {verdict,note,url}
  const [draft, setDraft] = useState(null);                // {title,lede,body,tags,meta}
  const [published, setPublished] = useState([]);          // готовые материалы
  const [stage, setStage] = useState("collect");
  const [busy, setBusy] = useState(null);                  // подпись активной операции
  const [error, setError] = useState(null);

  const selected = useMemo(() => collected.filter((c) => c.selected), [collected]);

  const reached = {
    collect: true,
    analyze: collected.length > 0,
    rewrite: Object.keys(analysis).length > 0,
    publish: !!draft,
  };

  // ── Сбор ─────────────────────────────────────────────────────────────────
  async function collect() {
    if (!topic.trim()) { setError("Укажите тему."); return; }
    setError(null); setBusy("Поиск свежих материалов…");
    try {
      const text = await callClaude({
        web: true,
        system:
          "Ты — модуль сбора новостей. Через веб-поиск найди свежие материалы по теме " +
          'и верни ТОЛЬКО JSON-массив из 5 объектов {"title":"","source":"","url":"","date":"","summary":""}. ' +
          "summary — твоё краткое изложение своими словами (1–2 предложения), НЕ копируй текст источника. Без markdown.",
        user: `Тема: ${topic}`,
      });
      const items = parseJson(text).map((x) => ({ ...x, id: uid(), selected: true }));
      setCollected(items);
      setAnalysis({}); setDraft(null);
      setStage("analyze");
      return items;
    } catch (e) {
      setError(humanize(e));
    } finally { setBusy(null); }
  }

  // ── Анализ (по одному материалу, чтобы ответ не обрезался по лимиту токенов) ─
  async function analyze(items = selected) {
    if (!items.length) { setError("Не выбрано ни одного материала."); return; }
    setError(null);
    const map = { ...analysis };
    let failed = 0;
    try {
      for (let i = 0; i < items.length; i++) {
        const c = items[i];
        setBusy(`Анализ материалов… ${i + 1}/${items.length}`);
        try {
          const text = await callClaude({
            system:
              "Ты — аналитический модуль редакции. Проанализируй ОДИН материал и верни ТОЛЬКО JSON-объект " +
              '{"category":"","importance":1-5,"tone":"","keyFacts":["..."],"claims":[{"claim":"","why":""}]}. ' +
              "Не более 4 keyFacts и 3 claims, формулируй коротко. claims помечают к проверке — ничего не подтверждай. Без markdown.",
            user: JSON.stringify({ title: c.title, summary: c.summary }),
          });
          map[c.id] = parseJson(text);
          setAnalysis({ ...map });
        } catch {
          failed++;
        }
      }
      if (!Object.keys(map).length) {
        setError("Не удалось разобрать ответы модели ни по одному материалу. Попробуйте ещё раз.");
        return;
      }
      if (failed) setError(`Не разобрано материалов: ${failed} — они пропущены, остальные проанализированы.`);
      setStage("rewrite");
      return map;
    } finally { setBusy(null); }
  }

  // ── Верификация фактов (по каждому помеченному утверждению — отдельный поиск) ─
  async function verifyClaims(items = selected) {
    const targets = [];
    items.forEach((it) =>
      (analysis[it.id]?.claims || []).forEach((c, idx) =>
        targets.push({ key: `${it.id}::${idx}`, claim: c.claim })));
    if (!targets.length) { setError("Нет утверждений для проверки. Сначала выполните анализ."); return; }
    setError(null);
    const map = { ...verdicts };
    let failed = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        setBusy(`Проверка фактов… ${i + 1}/${targets.length}`);
        try {
          const text = await callClaude({
            web: true,
            system:
              "Ты — модуль фактчекинга. Проверь утверждение через веб-поиск НЕЗАВИСИМЫХ источников и верни ТОЛЬКО JSON " +
              '{"verdict":"подтверждено|спорно|не найдено","note":"кратко","url":""}. ' +
              "verdict=подтверждено только при согласии нескольких независимых источников; спорно — при противоречиях; " +
              "не найдено — если подтверждений нет. Без markdown.",
            user: `Утверждение: ${targets[i].claim}`,
          });
          map[targets[i].key] = parseJson(text);
          setVerdicts({ ...map });
        } catch { failed++; }
      }
      if (failed) setError(`Не удалось проверить утверждений: ${failed}.`);
    } finally { setBusy(null); }
  }

  // ── Рерайтинг ──────────────────────────────────────────────────────────────
  async function rewrite(items = selected, anMap = analysis) {
    if (!items.length) { setError("Нет источников для материала."); return; }
    setError(null); setBusy("Генерация материала…");
    try {
      const sources = items.map((c) => ({
        source: c.source, title: c.title, summary: c.summary,
        keyFacts: anMap[c.id]?.keyFacts || [],
      }));
      const text = await callClaude({
        system:
          "Ты — выпускающий редактор. На основе источников напиши ОРИГИНАЛЬНЫЙ новостной материал на русском: " +
          "нейтральный тон, НЕ копируй формулировки источников, не выдумывай факты, цифры и цитаты сверх данных, " +
          "атрибутируй ключевые факты источникам. Верни ТОЛЬКО JSON " +
          '{"title":"","lede":"","body":"","tags":["..."],"meta":""}: body — текст с абзацами через \\n\\n ' +
          "объёмом до 250 слов, meta до 160 символов. Без markdown.",
        user: `Тема: ${topic}\nИсточники:\n${JSON.stringify(sources)}`,
      });
      const d = parseJson(text);
      setDraft(d);
      setStage("publish");
      return d;
    } catch (e) {
      setError(humanize(e));
    } finally { setBusy(null); }
  }

  // ── Полный прогон ──────────────────────────────────────────────────────────
  async function runPipeline() {
    const items = await collect();
    if (!items) return;
    const an = await analyze(items);
    if (!an) return;
    await rewrite(items, an);
  }

  function publish() {
    if (!draft) return;
    setPublished((p) => [
      { ...draft, id: uid(), publishedAt: new Date(), sources: selected.map((s) => ({ source: s.source, url: s.url })) },
      ...p,
    ]);
    setDraft(null);
    setStage("collect");
  }

  function toggle(id) {
    setCollected((c) => c.map((x) => (x.id === id ? { ...x, selected: !x.selected } : x)));
  }

  return (
    <div className="min-h-screen bg-stone-100 text-stone-900">
      {/* Шапка */}
      <header className="border-b border-stone-300 bg-white sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-5 py-3 flex items-center gap-3">
          <div className="w-8 h-8 rounded bg-red-700 grid place-items-center">
            <Sparkles className="w-4 h-4 text-white" />
          </div>
          <div className="leading-tight">
            <div className="font-semibold tracking-tight">Редакция · AI-конвейер</div>
            <div className="text-xs text-stone-500">сбор → анализ → рерайтинг → публикация</div>
          </div>
          <div className="ml-auto text-xs text-stone-400">claude-sonnet-4-6</div>
        </div>

        {/* Тема + запуск */}
        <div className="max-w-5xl mx-auto px-5 pb-3 flex gap-2">
          <div className="flex-1 flex items-center gap-2 bg-stone-50 border border-stone-300 rounded-md px-3">
            <Search className="w-4 h-4 text-stone-400" />
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !busy && collect()}
              placeholder="Тема, по которой собрать новости…"
              className="flex-1 py-2 bg-transparent outline-none text-sm"
            />
          </div>
          <button
            onClick={collect} disabled={!!busy}
            className="px-3 py-2 rounded-md border border-stone-300 bg-white hover:bg-stone-50 disabled:opacity-40 text-sm font-medium flex items-center gap-1.5"
          >
            <Search className="w-4 h-4" /> Собрать
          </button>
          <button
            onClick={runPipeline} disabled={!!busy}
            className="px-3 py-2 rounded-md bg-red-700 text-white hover:bg-red-800 disabled:opacity-40 text-sm font-medium flex items-center gap-1.5"
          >
            <Zap className="w-4 h-4" /> Прогнать
          </button>
        </div>

        {/* Стейджи */}
        <div className="max-w-5xl mx-auto px-5 pb-3 flex items-center gap-1 text-sm overflow-x-auto">
          {STAGES.map((s, i) => {
            const Icon = s.icon;
            const active = stage === s.id;
            const ok = reached[s.id];
            return (
              <React.Fragment key={s.id}>
                <button
                  onClick={() => ok && setStage(s.id)}
                  disabled={!ok}
                  className={
                    "flex items-center gap-1.5 px-2.5 py-1 rounded-md whitespace-nowrap transition " +
                    (active ? "bg-stone-900 text-white"
                      : ok ? "text-stone-700 hover:bg-stone-100"
                      : "text-stone-300 cursor-default")
                  }
                >
                  <Icon className="w-3.5 h-3.5" /> {s.label}
                </button>
                {i < STAGES.length - 1 && <ChevronRight className="w-3.5 h-3.5 text-stone-300" />}
              </React.Fragment>
            );
          })}
          {busy && (
            <span className="ml-auto flex items-center gap-1.5 text-xs text-stone-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> {busy}
            </span>
          )}
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-5 py-6 space-y-4">
        {error && (
          <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-800 rounded-lg p-3 text-sm">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)}><X className="w-4 h-4" /></button>
          </div>
        )}

        {stage === "collect" && (
          <Empty
            icon={Search}
            title="Соберите материалы по теме"
            text="Введите тему вверху и нажмите «Собрать» — модуль найдёт свежие публикации через веб-поиск. «Прогнать» выполнит все четыре этапа подряд."
          />
        )}

        {stage === "analyze" && (
          <Collected
            items={collected} analysis={analysis} onToggle={toggle}
            onAnalyze={() => analyze()} busy={!!busy} selectedCount={selected.length}
          />
        )}

        {stage === "rewrite" && (
          <AnalysisView
            items={collected} analysis={analysis} verdicts={verdicts}
            onVerify={() => verifyClaims()}
            onRewrite={() => rewrite()} busy={!!busy} selectedCount={selected.length}
          />
        )}

        {stage === "publish" && draft && (
          <Draft draft={draft} setDraft={setDraft} onPublish={publish} sources={selected} />
        )}

        {published.length > 0 && <Feed items={published} />}
      </main>

      <footer className="max-w-5xl mx-auto px-5 pb-8 text-xs text-stone-400">
        Демо-платформа. Факты, цифры и цитаты, предложенные ИИ, проверяйте по первоисточникам до публикации.
      </footer>
    </div>
  );
}

// ── Компоненты этапов ───────────────────────────────────────────────────────
function Empty({ icon: Icon, title, text }) {
  return (
    <div className="bg-white border border-stone-300 rounded-lg p-10 text-center">
      <Icon className="w-8 h-8 text-stone-300 mx-auto mb-3" />
      <div className="font-semibold mb-1">{title}</div>
      <p className="text-sm text-stone-500 max-w-md mx-auto">{text}</p>
    </div>
  );
}

function Collected({ items, analysis, onToggle, onAnalyze, busy, selectedCount }) {
  return (
    <div className="bg-white border border-stone-300 rounded-lg">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-stone-200">
        <span className="text-xs font-semibold text-stone-500 uppercase tracking-wide">
          Собрано · {items.length} · выбрано {selectedCount}
        </span>
        <button
          onClick={onAnalyze} disabled={busy || !selectedCount}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-40 text-sm font-medium"
        >
          <Microscope className="w-4 h-4" /> Проанализировать <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
      <ul className="divide-y divide-stone-100">
        {items.map((it) => (
          <li key={it.id} className="px-4 py-3 flex gap-3">
            <input type="checkbox" checked={it.selected} onChange={() => onToggle(it.id)} className="mt-1.5 accent-red-700" />
            <div className="flex-1 min-w-0">
              <div className="font-medium leading-snug">{it.title}</div>
              <p className="text-sm text-stone-600 mt-0.5">{it.summary}</p>
              <div className="flex items-center gap-2 mt-1 text-xs text-stone-400">
                <span>{it.source}</span>{it.date && <span>· {it.date}</span>}
                {it.url && (
                  <a href={it.url} target="_blank" rel="noreferrer" className="flex items-center gap-0.5 hover:text-red-700">
                    источник <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ImportanceDots({ n = 0 }) {
  return (
    <span className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={"w-1.5 h-1.5 rounded-full " + (i <= n ? "bg-red-600" : "bg-stone-200")} />
      ))}
    </span>
  );
}

function VerdictBadge({ v }) {
  if (!v) return null;
  const map = {
    "подтверждено": "bg-green-100 text-green-800 border-green-200",
    "спорно": "bg-amber-100 text-amber-800 border-amber-200",
    "не найдено": "bg-stone-100 text-stone-600 border-stone-200",
  };
  const cls = map[v.verdict] || map["не найдено"];
  return (
    <a href={v.url || undefined} target="_blank" rel="noreferrer"
       className={"inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] " + cls}>
      {v.verdict}{v.url && <ExternalLink className="w-2.5 h-2.5" />}
    </a>
  );
}

function AnalysisView({ items, analysis, verdicts, onVerify, onRewrite, busy, selectedCount }) {
  const rows = items.filter((it) => it.selected && analysis[it.id]);
  return (
    <div className="bg-white border border-stone-300 rounded-lg">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-stone-200">
        <span className="text-xs font-semibold text-stone-500 uppercase tracking-wide">Анализ и верификация</span>
        <div className="flex gap-2">
          <button
            onClick={onVerify} disabled={busy || !selectedCount}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-stone-300 bg-white hover:bg-stone-50 disabled:opacity-40 text-sm font-medium"
          >
            <ShieldQuestion className="w-4 h-4" /> Проверить факты
          </button>
          <button
            onClick={onRewrite} disabled={busy || !selectedCount}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-700 text-white hover:bg-red-800 disabled:opacity-40 text-sm font-medium"
          >
            <PenLine className="w-4 h-4" /> Сгенерировать материал <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <ul className="divide-y divide-stone-100">
        {rows.map((it) => {
          const a = analysis[it.id];
          return (
            <li key={it.id} className="px-4 py-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium">{it.title}</span>
                {a.category && <span className="px-2 py-0.5 bg-stone-100 border border-stone-200 rounded text-xs">{a.category}</span>}
                {a.tone && <span className="text-xs text-stone-500">тон: {a.tone}</span>}
                <span className="ml-auto flex items-center gap-1 text-xs text-stone-400">важность <ImportanceDots n={a.importance} /></span>
              </div>
              {a.keyFacts?.length > 0 && (
                <ul className="mt-1.5 text-sm text-stone-700 list-disc pl-5 space-y-0.5">
                  {a.keyFacts.map((f, i) => <li key={i}>{f}</li>)}
                </ul>
              )}
              {a.claims?.length > 0 && (
                <div className="mt-2 space-y-1">
                  {a.claims.map((c, i) => (
                    <div key={i} className="flex gap-2 text-sm items-start">
                      <ShieldQuestion className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                      <span className="flex-1">
                        <span className="text-stone-800">{c.claim}</span>
                        <span className="text-stone-400"> — {c.why}</span>
                      </span>
                      <VerdictBadge v={verdicts[`${it.id}::${i}`]} />
                    </div>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Draft({ draft, setDraft, onPublish, sources }) {
  const upd = (k, v) => setDraft({ ...draft, [k]: v });
  const serif = { fontFamily: 'Georgia, "Times New Roman", serif' };
  return (
    <div className="bg-white border border-stone-300 rounded-lg overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-stone-200">
        <span className="text-xs font-semibold text-stone-500 uppercase tracking-wide">Черновик материала</span>
        <button
          onClick={onPublish}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-700 text-white hover:bg-red-800 text-sm font-medium"
        >
          <Send className="w-4 h-4" /> Опубликовать
        </button>
      </div>
      <div className="p-4 space-y-3">
        <input
          value={draft.title} onChange={(e) => upd("title", e.target.value)}
          style={serif} className="w-full text-2xl font-bold outline-none"
        />
        <textarea
          value={draft.lede} onChange={(e) => upd("lede", e.target.value)}
          style={serif} rows={2}
          className="w-full text-lg text-stone-700 italic outline-none resize-none"
        />
        <textarea
          value={draft.body} onChange={(e) => upd("body", e.target.value)}
          style={serif} rows={12}
          className="w-full text-lg leading-relaxed outline-none resize-none"
        />
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-stone-100">
          <Tags className="w-4 h-4 text-stone-400" />
          {(draft.tags || []).map((t, i) => (
            <span key={i} className="px-2 py-0.5 bg-stone-100 border border-stone-200 rounded text-xs">{t}</span>
          ))}
        </div>
        <div className="text-xs text-stone-500">
          <span className="font-medium">meta</span> ({(draft.meta || "").length}/160): {draft.meta}
        </div>
        {sources.length > 0 && (
          <div className="text-xs text-stone-400">
            Источники: {sources.map((s) => s.source).join(", ")}
          </div>
        )}
      </div>
    </div>
  );
}

function Feed({ items }) {
  return (
    <div className="bg-white border border-stone-300 rounded-lg">
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-stone-200">
        <Newspaper className="w-4 h-4 text-stone-500" />
        <span className="text-xs font-semibold text-stone-500 uppercase tracking-wide">Лента публикаций · {items.length}</span>
      </div>
      <ul className="divide-y divide-stone-100">
        {items.map((a) => (
          <li key={a.id} className="px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="px-1.5 py-0.5 bg-green-100 text-green-800 rounded text-[10px] font-semibold uppercase">Опубликовано</span>
              <span className="text-xs text-stone-400">{a.publishedAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</span>
            </div>
            <div className="font-semibold mt-1" style={{ fontFamily: 'Georgia, serif' }}>{a.title}</div>
            <p className="text-sm text-stone-600 mt-0.5 line-clamp-2">{a.lede}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function humanize(e) {
  if (e instanceof SyntaxError) return "Модель вернула ответ не в формате JSON. Попробуйте ещё раз.";
  return "Сбой запроса: " + (e?.message || "неизвестная ошибка");
}
