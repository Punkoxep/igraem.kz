---
name: shadcn-ui
description: >-
  Guides the migration of Figma UI designs into the Vite + React + TypeScript
  frontend (`client/`) using `shadcn/ui` MCP tools, Tailwind CSS semantic
  theme tokens, strict preservation of business logic, and build verification.
  Use when implementing or updating UI screens and components from Figma in
  `client/`.
---

# Правила переноса дизайна из Figma в `client/` (Vite + React + TypeScript)

Используй этот скилл при любом переносе макетов из Figma и верстке/рефакторинге экранов в папке `client/`.

## Обязательные правила

1. **Сначала проверяй `shadcn` MCP и устанавливай официальные компоненты**
   - Перед написанием любых UI-примитивов (кнопки, модалки/диалоги, инпуты, селекты, вкладки, бейджи, карточки, таблицы, тосты и т.д.) **всегда** сначала проверяй доступные компоненты и их примеры через `shadcn` MCP.
   - Устанавливай нужные компоненты командой `npx shadcn@latest add <component>` внутри папки `client/` (на хосте или в окружении с Node.js), вместо того чтобы писать дубликаты UI-примитивов с нуля.
   - При первом подключении `shadcn` в `client/` убедись, что корректно настроены `components.json`, алиасы TypeScript и локальный сборщик Tailwind CSS.

2. **Используй Tailwind CSS и CSS-переменные темы вместо хардкода hex-цветов**
   - Применяй классы Tailwind CSS и семантические CSS-переменные темы (`bg-background`, `text-foreground`, `bg-card`, `text-muted-foreground`, `border`, `bg-primary`, `text-primary-foreground`, `destructive` и т.д.) вместо захардкоженных hex-цветов везде, где цвет соответствует токену из Figma.
   - При необходимости добавь недостающие токены в `:root` в `client/src/index.css`, чтобы тема оставалась единой.

3. **Строго сохраняй всю существующую бизнес-логику и интеграции**
   - При переносе любого экрана из Figma **категорически запрещено** ломать или упрощать логику:
     - сохраняй все существующие API-вызовы (`client/src/services/`), эндпоинты, query-параметры и форматы payload;
     - сохраняй клиентскую валидацию форм (маску телефона, проверки ИИН, ограничения длительности и слотов, Canvas-санитайзер загрузки фото игроков);
     - сохраняй обработку ошибок (тосты/сообщения об ошибках с бэкенда), состояния загрузки/пустых экранов, логику TTLock и GPS-геозоны;
     - сохраняй интеграцию Google-авторизации (Google Identity Services) и поток завершения профиля.

4. **Обязательно проверяй сборку клиента после каждого экрана**
   - После каждого перенесённого или обновлённого экрана обязательно запускай проверку сборки:
     ```bash
     npm run client:build
     ```
     (на хосте из корня проекта или внутри контейнера `sports_ground_app`, если Node.js на хосте отсутствует) и убедись, что TypeScript (`tsc`) и `vite build` завершаются с кодом `0`.

5. **Изоляция секретов Figma**
   - Никогда не сохраняй токены Figma API (`figd_...`) в файлах проекта, `.env.example`, Git-коммитах или клиентском коде — ключ должен находиться только в локальном `mcp_config.json`.
