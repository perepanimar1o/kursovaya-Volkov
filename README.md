# Редактор новостного портала на базе ИИ

Веб-приложение, реализующее сквозной редакционный конвейер на основе большой языковой модели:
**сбор → анализ → верификация → рерайтинг → публикация**. Ключевая особенность — обязательная
стадия верификации: каждое проверяемое утверждение получает статус (подтверждено / спорно /
не найдено) со ссылкой на независимый источник.

Фронтенд — React + Vite. Бэкенд — **Cloudflare Worker**, который отдаёт статику и проксирует
запросы к Anthropic Messages API. Ключ Anthropic хранится только на сервере (секрет Worker)
и в браузер не попадает.

## Архитектура

```
Браузер (React/Vite)
   │  POST /api/claude  { system, user, web }
   ▼
Cloudflare Worker (worker/index.js)
   │  + x-api-key (секрет ANTHROPIC_API_KEY)
   │  + model, max_tokens, инструмент web_search (если web=true)
   ▼
Anthropic Messages API
```

Тот же Worker раздаёт собранный фронтенд из `dist/` (SPA-фолбэк на `index.html`).
Запросы `/api/*` обрабатывает Worker, остальное отдаётся как статика.

## Требования

- Node.js 18+
- Аккаунт Cloudflare и `wrangler` (ставится как dev-зависимость)
- Ключ Anthropic API

## Установка

```bash
npm install
```

## Локальный запуск

Вариант А — всё одним процессом (ближе к проду):

```bash
cp .dev.vars.example .dev.vars   # вписать свой ANTHROPIC_API_KEY
npm run cf:dev                    # build + wrangler dev  →  http://localhost:8787
```

Вариант Б — с горячей перезагрузкой фронтенда (два терминала):

```bash
# терминал 1: API на :8787
npx wrangler dev
# терминал 2: фронтенд на :5173 (проксирует /api на :8787)
npm run dev
```

## Деплой на Cloudflare

```bash
# один раз — сохранить ключ как секрет Worker:
npx wrangler secret put ANTHROPIC_API_KEY

# сборка фронтенда + публикация Worker со статикой:
npm run deploy
```

После деплоя приложение доступно по адресу `https://news-editor.<ваш-субдомен>.workers.dev`.

## Переменные окружения и секреты

| Имя | Где задаётся | Назначение |
|---|---|---|
| `ANTHROPIC_API_KEY` | `wrangler secret put` (прод) / `.dev.vars` (локально) | ключ Anthropic API |

`.dev.vars` и реальный ключ в репозиторий не коммитятся (см. `.gitignore`).

## Структура

```
news-editor/
├── index.html              # точка входа Vite
├── vite.config.js          # dev-прокси /api → :8787
├── tailwind.config.js
├── postcss.config.js
├── wrangler.toml           # Worker + статика + SPA-фолбэк
├── package.json
├── .dev.vars.example       # шаблон локального секрета
├── src/
│   ├── main.jsx
│   ├── index.css           # директивы Tailwind
│   ├── api.js              # клиент к /api/claude (без ключа)
│   └── NewsPlatform.jsx    # UI конвейера
└── worker/
    └── index.js            # прокси к Anthropic + раздача статики
```

## Безопасность
- Достоверность фактов остаётся за стадией верификации и ручной проверкой редактором;
  материалы, предложенные ИИ, проверяйте до публикации.

## Ограничения

Это прототип. Нет хранения данных, расписания сбора, дедупликации сюжетов и интеграции с CMS —
см. раздел «Дальнейшая работа» в курсовом проекте.
