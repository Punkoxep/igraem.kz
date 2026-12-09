# Архитектурная документация платформы IGRAEM.KZ

> **Версия документации:** 1.0.0  
> **Дата актуализации:** Октябрь 2026 г.  
> **Статус проекта:** Production / Stable

---

## 1. Введение и назначение системы

**IGRAEM.KZ** — цифровая экосистема совместного использования и управления спортивной инфраструктурой (Sports Ground Sharing Platform) с интеграцией IoT-оборудования умных замков (TTLock), сервисов верификации граждан Республики Казахстан (ИИН) и геораспределенного контроля доступа.

### Основные задачи платформы:
1. **Автоматизация доступа:** Бесключевой санкционированный доступ на закрытые спортивные площадки (футбольные, баскетбольные, волейбольные корты при общеобразовательных школах и муниципальных объектах) через мобильный веб-интерфейс, QR-коды и Wi-Fi/Bluetooth контроллеры.
2. **Управление расписанием и бронированием:** Разделение времени использования площадок между учебным процессом школ (Passage Mode / свободный проход по расписанию уроков физкультуры) и коммерческим/общественным бронированием во внеурочное время.
3. **Матчмейкинг и социализация:** Поиск игроков, формирование команд («Ищу игроков»), генерация инвайт-ссылок и спонтанные чекины через динамические QR-коды на объектах.
4. **Модуль турниров и соревнований:** Организация и модерация спортивных мероприятий под управлением администраторов и кураторов спортивных клубов.
5. **Муниципальная аналитика:** Дашборд загрузки объектов, тепловые карты посещаемости (Heatmap), отчеты для районных акиматов и мониторинг инцидентов.

---

## 2. Общий технологический стек

| Уровень (Tier) | Технология | Версия | Описание и назначение |
|---|---|---|---|
| **Runtime Environment** | Node.js | `>=20.12.0` (Alpine) | Асинхронный серверный рантайм |
| **Backend Framework** | Express.js | `^4.19.2` | REST API, маршрутизация, middleware конвейер |
| **Язык программирования (Backend)** | TypeScript | `^5.4.5` | Строгая типизация серверного кода и контроллеров |
| **ORM & Миграции** | Prisma ORM | `^5.14.0` | Моделирование схемы, типобезопасные запросы, миграции БД |
| **База данных** | PostgreSQL | `16-alpine` | Реляционная СУБД, ACID-транзакции, хранение геоданных |
| **Frontend Framework** | React | `^18.2.0` | Компонентный интерфейс клиентского приложения (SPA) |
| **Frontend Tooling** | Vite | `^5.1.6` | Быстрая сборка, HMR, оптимизация продакшн-бандла |
| **Стилизация UI** | Tailwind CSS | `^3.4.0` | Утилитарный CSS-фреймворк, мобильно-адаптивный дизайн |
| **Картография** | Leaflet | `^1.9.4` | Интерактивная карта кортов, кастомные SVG-маркеры, геолокация |
| **Иконки интерфейса** | Lucide React | `^0.344.0` | Набор масштабируемых векторных иконок |
| **IoT & Замки** | TTLock Cloud API / SDK | Cloud API v3 | Управление умными контроллерами дверей, шлюзами G2 |
| **Email-нотификации** | Resend API | `^3.5.0` | Транзакционные письма (сброс паролей, верификация email) |
| **Push-нотификации** | Web-Push / Service Worker | `^3.6.7` | Браузерные PWA-уведомления по стандарту VAPID |
| **Фоновые задачи** | node-cron / setInterval | `^3.0.3` | Регулярные воркеры (Passage Mode, No-Show автобан, пинг) |
| **Контейнеризация** | Docker & Docker Compose | Docker v26+, Compose v2 | Изолированная оркестрация сервисов `app` и `db` |

---

## 3. Структура каталогов проекта

```
igraem.kz/
├── .dockerignore                  # Правила исключения контекста Docker
├── .env                           # Локальные переменные окружения
├── .env.example                   # Шаблон переменных окружения для деплоя
├── docker-compose.yml             # Конфигурация сервисов Docker (app + db)
├── Dockerfile                     # Мультистейдж сборка бэкенда и фронтенда
├── package.json                   # Зависимости и скрипты бэкенда
├── tsconfig.json                  # Конфигурация компилятора TypeScript
│
├── prisma/                        # Слой базы данных
│   ├── schema.prisma              # Основная схема сущностей PostgreSQL
│   └── seed.ts                    # Сид начальных площадок и аккаунтов
│
├── client/                        # Клиентское React-приложение (SPA)
│   ├── package.json               # Зависимости фронтенда
│   ├── vite.config.ts             # Конфигурация Vite
│   ├── index.html                 # Точка входа SPA
│   └── src/
│       ├── App.tsx                # Главный компонент, роутер вкладок и модалок
│       ├── types.ts               # Типы площадок, бронирований, пользователей
│       ├── components/            # UI-компоненты экранов и диалогов
│       │   ├── MapView.tsx        # Интерактивная карта объектов
│       │   ├── VenueCardModal.tsx # Карточка площадки и выбор слотов
│       │   ├── BookingsTab.tsx    # Экран активных/прошедших бронирований
│       │   ├── RequestsTab.tsx    # Экран поиска игроков и входящих заявок
│       │   ├── ProfileTab.tsx     # Профиль пользователя и управление доступом
│       │   └── events/            # Компоненты модуля мероприятий
│       │       ├── CreateEventModal.tsx # Подача заявки на турнир
│       │       ├── EventDetailModal.tsx # Карточка мероприятия
│       │       └── AdminEventsModal.tsx # Модерация мероприятий
│       ├── services/
│       │   └── api.ts             # Клиентский HTTP-сервис API
│       └── utils/                 # Утилиты (геолокация, даты, webPush)
│
├── src/                           # Исходный код бэкенда (Node.js/Express)
│   ├── server.ts                  # Точка входа HTTP-сервера, запуск cron-сервисов
│   ├── app.ts                     # Инициализация Express, CORS, статическая раздача
│   ├── config/                    # Конфигурационные модули
│   │   ├── env.ts                 # Валидация и парсинг переменных окружения
│   │   ├── prisma.ts              # Синглтон Prisma Client
│   │   └── features.ts            # Конфигуратор Feature Flags
│   ├── controllers/               # Контроллеры обработки REST API запросов
│   │   ├── authController.ts      # Регистрация, вход, Google OAuth, ИИН, email
│   │   ├── groundsController.ts   # Каталог площадок, доступность слотов, отзывы
│   │   ├── bookingsController.ts  # Жизненный цикл броней, матчмейкинг, инвайты
│   │   ├── locksController.ts     # Разблокировка замков (онлайн/офлайн/QR/кнопка)
│   │   ├── eventsController.ts    # Публичные турниры, подача заявок
│   │   ├── adminEventsController.ts # Модерация заявок, KPI, назначение площадок
│   │   ├── adminController.ts     # Пользователи, роли, баны, шлюзы, аналитика
│   │   ├── issuesController.ts    # Обработка жалоб пользователей и инцидентов
│   │   └── notificationsController.ts # Web-Push подписки, VAPID
│   ├── middlewares/               # Промежуточные обработчики
│   │   ├── authMiddleware.ts      # JWT верификация + синхронизация ролей с БД
│   │   └── featureMiddleware.ts   # Защита эндпоинтов флагами (requireFeature)
│   ├── routes/
│   │   └── index.ts               # Главный реестр всех маршрутов API v1
│   ├── services/                  # Бизнес-сервисы и интеграции
│   │   ├── ttlockService.ts       # Клиент TTLock Cloud API, OAuth2, fallback PIN
│   │   ├── cronService.ts         # Шедулер фоновых задач и Passage Mode
│   │   ├── emailService.ts        # Отправка писем через Resend API
│   │   └── notificationService.ts # Диспетчер Web-Push нотификаций VAPID
│   ├── utils/                     # Вспомогательные библиотеки
│   │   ├── iinValidator.ts        # Алгоритм проверки ИИН Республики Казахстан
│   │   └── dateUtils.ts           # Работа с часовым поясом Asia/Almaty
│   └── public/                    # Статический портал администратора / Акимата
│       ├── index.html             # Панель управления оператора (Dashboard)
│       └── sw.js                  # Service Worker для Push-уведомлений
│
├── docs/                          # Полный комплект технической документации
└── scripts/                       # Скрипты генерации ассетов и иконок
```

---

## 4. Архитектурные уровни системы

```
                                  [ КЛИЕНТЫ ]
                  ┌────────────────────┴────────────────────┐
                  ▼                                         ▼
         Мобильные пользователи                      Администраторы / Акимат
         (React SPA / PWA Mobile)                   (Admin Portal / Web Dashboard)
                  │                                         │
                  └────────────────────┬────────────────────┘
                                       │ HTTPS / JSON / WebSockets
                                       ▼
                         [ СЕТЕВОЙ ШЛЮЗ & DOCKER ]
                               Nginx / Express.js
                       (CORS, Rate Limiter, Body Parser)
                                       │
                                       ▼
                       [ MIDDLEWARE PIPELINE ]
             ├── authenticateJwt (JWT Verify & Fresh DB User Lookup)
             ├── requireAdmin / requireTester / requireSchool (RBAC)
             └── requireFeature (Feature Flags Gatekeeper)
                                       │
                                       ▼
                         [ КОНТРОЛЛЕРЫ REST API ]
  ┌───────────────┬───────────────┬────────────────┬───────────────┬───────────────┐
  │  Auth/Profile │ Grounds/Slots │ Bookings/Match │  Locks/IoT    │ Events/Admin  │
  └───────┬───────┴───────┬───────┴────────┬───────┴───────┬───────┴───────┬───────┘
          │               │                │               │               │
          ▼               ▼                ▼               ▼               ▼
                       [ СЕРВИСНЫЙ СЛОЙ (SERVICES) ]
          ├── TTLockService      (OAuth2, Remote Unlock, Offline PIN Fallback)
          ├── CronService        (Passage Mode 08:01, No-Show Auto-Ban, Sync)
          ├── NotificationService(Web-Push VAPID, 30-min Reminders)
          └── EmailService       (Resend Transactional Mailer)
                                       │
                                       ▼
                     [ УРОВЕНЬ ДАННЫХ (PRISMA ORM) ]
             Типобезопасные запросы к реляционной модели данных
                                       │
                                       ▼
                         [ ХРАНИЛИЩЕ ДАННЫХ ]
                        PostgreSQL 16 Database
             (ACID Transactions, Multi-role Users, IoT Logs)
```

---

## 5. Потоки данных (Data Flows)

### 5.1. Поток аутентификации и верификации пользователя

```mermaid
sequenceDiagram
    autonumber
    actor User as Пользователь (Клиент)
    participant Client as React SPA (Client)
    participant API as Backend AuthController
    participant IIN as IIN Validator
    participant DB as PostgreSQL (Prisma)
    participant Email as Resend Email Service

    alt Регистрация по номеру телефона
        User->>Client: Ввод телефона, ФИО, пароля, ИИН
        Client->>API: POST /api/v1/auth/register
        API->>IIN: validateIIN(iin) — проверка длины, века, пола и контрольных сумм
        IIN-->>API: { isValid: true, gender, birthDate }
        API->>DB: prisma.user.create(hashPassword)
        DB-->>API: User Record
        API-->>Client: 201 Created { token, user }
    else Вход через Google OAuth
        User->>Client: Нажатие «Войти через Google»
        Client->>API: POST /api/v1/auth/google { idToken }
        API->>DB: Поиск по google_id или email
        DB-->>API: User or null
        alt Новый пользователь Google
            API->>DB: Создание профиля с auth_provider="google"
        end
        API-->>Client: 200 OK { token, user, requiresPhoneCompletion }
    end

    opt Привязка и подтверждение Email
        User->>Client: Ввод Email в профиле
        Client->>API: POST /api/v1/user/send-email-verification
        API->>DB: Сохранение pending_email и 6-значного кода
        API->>Email: Отправка HTML-письма с кодом (10 мин)
        User->>Client: Ввод 6-значного кода
        Client->>API: POST /api/v1/user/verify-email { code }
        API->>DB: Валидация кода -> email = pending_email
        API-->>Client: 200 OK { success: true }
    end
```

### 5.2. Поток поиска слотов и создания бронирования

```mermaid
sequenceDiagram
    autonumber
    actor User as Пользователь
    participant Client as React SPA
    participant Controller as BookingsController
    participant DB as PostgreSQL
    participant Lock as TTLock Service

    User->>Client: Выбор площадки, даты и слотов (например, 18:00 - 19:00)
    Client->>Controller: GET /api/v1/grounds/:id/slots?date=YYYY-MM-DD
    Controller->>DB: Запрос бронирований + утвержденных турниров + расписания школы
    DB-->>Controller: Occupied intervals
    Controller-->>Client: 200 OK { occupiedSlots: [...], schoolHours: {...} }

    User->>Client: Подтверждение бронирования («Забронировать»)
    Client->>Controller: POST /api/v1/bookings { ground_id, date, start_time, end_time }
    Controller->>DB: Проверка на пересечение слотов (Double-booking check)
    Controller->>DB: Проверка школьных часов (если школа и будни — запрет)
    Controller->>DB: Проверка бана пользователя (UserBan check)
    Controller->>DB: prisma.booking.create(status: "confirmed")
    DB-->>Controller: Booking ID + invite_token
    Controller-->>Client: 201 Created { booking }
```

### 5.3. Поток открытия умного замка (Hybrid Unlock Strategy)

```mermaid
sequenceDiagram
    autonumber
    actor User as Пользователь у двери корта
    participant Client as React SPA
    participant LockCtrl as LocksController
    participant DB as PostgreSQL
    participant TTLock as TTLock Cloud API
    participant Hardware as Замок / Шлюз G2

    User->>Client: Нажатие кнопки «Открыть замок» или скан QR на двери
    Client->>LockCtrl: POST /api/v1/locks/open { bookingId, groundId, lat, lng }
    LockCtrl->>DB: Проверка прав: бронирование подтверждено, текущее время в диапазоне (-5 мин .. +10 мин)
    alt Доступ разрешен
        LockCtrl->>TTLock: TTLockService.unlockLock(lockId, isGatewayOnline)
        alt Шлюз G2 в сети (Онлайн режим)
            TTLock->>Hardware: Команда разблокировки через Wi-Fi
            Hardware-->>TTLock: Статус: Замок открыт (errcode: 0)
            TTLock-->>LockCtrl: { success: true, mode: "online_cloud" }
            LockCtrl->>DB: prisma.lockLog.create(success: true, method: "app_button")
            LockCtrl-->>Client: 200 OK { success: true, message: "Замок открыт" }
        else Шлюз оффлайн / Ошибка сети (Fallback режим)
            TTLock-->>LockCtrl: Gateway Offline
            LockCtrl->>LockCtrl: Генерация автономного алгоритмического PIN-кода (30 мин)
            LockCtrl->>DB: prisma.lockLog.create(method: "offline_passcode")
            LockCtrl-->>Client: 200 OK { success: true, mode: "offline_passcode", passcode: "123456" }
            Client->>User: Отображение клавиатурного PIN-кода для ввода на замке
        end
    else Вне диапазона времени бронирования
        LockCtrl-->>Client: 403 Forbidden { message: "Доступ разрешен только во время бронирования" }
    end
```

### 5.4. Поток модерации мероприятий и турниров

```mermaid
sequenceDiagram
    autonumber
    actor Org as Организатор (Tester / User)
    participant Client as React SPA
    participant EvCtrl as EventsController
    participant AdminCtrl as AdminEventsController
    actor Admin as Администратор площадки
    participant DB as PostgreSQL

    Org->>Client: Заполнение заявки (Название, Орг-я, Контакты, Площадка, Дата, Время)
    Client->>EvCtrl: POST /api/v1/events/apply
    EvCtrl->>DB: prisma.event.create(status: "PENDING")
    DB-->>EvCtrl: Event Record
    EvCtrl-->>Client: 201 Created (Заявка принята на модерацию)

    Admin->>Client: Открытие вкладки «Управление турнирами»
    Client->>AdminCtrl: GET /api/v1/admin/events?limit=100
    AdminCtrl->>DB: Запрос списка + подсчет counts (total, pending, approved, ...)
    DB-->>AdminCtrl: Events + Counts
    AdminCtrl-->>Client: 200 OK { data: [...], counts: { pending: 1, ... } }

    Admin->>Client: Клик «Одобрить заявку»
    Client->>AdminCtrl: PATCH /api/v1/admin/events/:id { status: "APPROVED" }
    AdminCtrl->>DB: Обновление статуса мероприятия
    AdminCtrl-->>Client: 200 OK (Мероприятие одобрено)
    Note over DB,Client: Слот на площадке автоматически блокируется для частных броней
```

---

## 6. Ролевая модель и матрица разграничения доступа (RBAC)

Система поддерживает динамическую многоролевую модель (`User.roles: string[]`). Роли нормализуются в нижний регистр (`user`, `school`, `teacher`, `tester`, `admin`, `superadmin`).

### 6.1. Описание ролей

1. **`user` (Client / Обычный гражданин):**
   - Просмотр каталога площадок на карте и доступности слотов.
   - Подача заявок на бронирование, онлайн-оплата слотов.
   - Открытие замка во время действующей брони (за 5 минут до начала и до окончания слота).
   - Приглашение друзей через уникальные инвайт-ссылки (`invite_token`).
   - Участие в матчмейкинге (подача запросов на присоединение к открытым слотам).
   - Публикация отзывов и оценок площадкам.
   - Отправка жалоб и сообщений о проблемах (`IssueReport`).

2. **`school` / `teacher` (Представитель учебного заведения):**
   - Все права обычного пользователя.
   - Принудительное дистанционное открытие замка (`force-unlock`) для проведения уроков физической культуры, секций и внеклассных занятий без необходимости создания коммерческой брони.
   - Гарантированный приоритет расписания школы над общественными бронями.

3. **`tester` (Тестировщик бета-функций):**
   - Доступ к скрытым бета-модулям платформы под Feature Flags (включая модуль «Мероприятия и Турниры»).
   - Подача расширенных заявок на спортивные турниры.
   - Участие в закрытом тестировании новых прошивок и протоколов открытия.

4. **`admin` / `superadmin` (Администратор системы / Представитель Акимата):**
   - Полный доступ к порталу администрирования (`/admin`).
   - Управление справочником площадок (создание, редактирование расписания, привязка TTLock Lock ID и шлюзов).
   - Модерация турниров и мероприятий (одобрение, отклонение, перенос на другой корт).
   - Управление пользователями: блокировка/разблокировка, назначение ролей (`admin`, `tester`, `school`), ручной сброс паролей.
   - Управление черным списком и штрафными санкциями (Bans / No-Show policy).
   - Аналитические дашборды: тепловые карты загрузки кортов, статистика уникальных игроков, отчетность для Акимата.
   - Ручной мониторинг и переключение статуса онлайн-шлюзов.

### 6.2. Матрица прав доступа к модулям платформы

| Модуль / Действие | `user` | `school` | `tester` | `admin` |
|---|:---:|:---:|:---:|:---:|
| Просмотр карты и свободных слотов | ✅ | ✅ | ✅ | ✅ |
| Создание бронирования и оплата | ✅ | ✅ | ✅ | ✅ |
| Открытие замка по своему бронированию | ✅ | ✅ | ✅ | ✅ |
| Принудительное открытие замка (Force Unlock) | ❌ | ✅ | ❌ | ✅ |
| Подача заявки на участие в открытом матче | ✅ | ✅ | ✅ | ✅ |
| Отправка жалобы об инциденте | ✅ | ✅ | ✅ | ✅ |
| Подача заявки на проведение турнира | ❌* | ❌* | ✅ | ✅ |
| Вкладка «Организация мероприятий» | ❌ | ❌ | ✅ | ✅ |
| Модерация и смена статусов турниров | ❌ | ❌ | ✅** | ✅ |
| Панель управления пользователями и ролями | ❌ | ❌ | ❌ | ✅ |
| Просмотр журнала проходов замков (Lock Logs) | ❌ | ❌ | ❌ | ✅ |
| Создание / редактирование площадок | ❌ | ❌ | ❌ | ✅ |
| Аналитика и тепловые карты для Акимата | ❌ | ❌ | ❌ | ✅ |

*\* Доступно только при включении Feature Flag в статус `public`.*  
*\*\* Пользователи с ролью `tester` имеют доступ к согласованию турнирной сетки в рамках бета-теста.*

---

## 7. Модель Feature Flags

Система управления функциональными флагами реализована в модуле [`src/config/features.ts`](file:///C:/Users/user/.gemini/antigravity/scratch/igraem.kz-main/src/config/features.ts) и контролируется мидлвейром [`featureMiddleware.ts`](file:///C:/Users/user/.gemini/antigravity/scratch/igraem.kz-main/src/middlewares/featureMiddleware.ts).

### Конфигурация флагов:
```typescript
export const FEATURES: Record<string, FeatureDefinition> = {
  EVENTS_TOURNAMENTS: {
    key: 'events_tournaments',
    name: 'Организация мероприятий и турниры',
    description: 'Модуль сетки турниров, командных соревнований и открытых мероприятий',
    status: 'testers', // 'testers' | 'public' | 'disabled'
  },
};
```

### Поведение статусов:
- `disabled`: Модуль полностью выключен для всех пользователей, эндпоинты возвращают `403 Forbidden`.
- `testers`: Модуль активен только для пользователей, у которых в массиве `roles` присутствует `tester`, `admin` или `superadmin`.
- `public`: Модуль открыт для всех зарегистрированных пользователей системы.
