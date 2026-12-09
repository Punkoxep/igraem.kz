# Документация базы данных платформы IGRAEM.KZ

> **СУБД:** PostgreSQL 16 (Alpine)  
> **ORM:** Prisma ORM 5.14.0  
> **Схема БД:** `prisma/schema.prisma`  
> **Часовой пояс по умолчанию:** `Asia/Almaty` (+05:00)

---

## 1. Диаграмма связей сущностей (Entity-Relationship Diagram)

```mermaid
erDiagram
    User ||--o{ Booking : "hosts"
    User ||--o{ BookingGuest : "attends"
    User ||--o{ LockLog : "unlocks"
    User ||--o{ UserBan : "receives"
    User ||--o{ Review : "writes"
    User ||--o{ IssueReport : "reports"
    User ||--o{ PushSubscription : "owns"
    User ||--o{ Event : "organizes"
    User ||--o{ EventParticipant : "participates"
    User ||--o{ JoinRequest : "requests"

    Ground ||--o{ Booking : "schedules"
    Ground ||--o{ Gateway : "equipped_with"
    Ground ||--o{ LockLog : "logs"
    Ground ||--o{ VenueDailyStats : "tracks"
    Ground ||--o{ UserBan : "bans_at"
    Ground ||--o{ Review : "reviewed_by"
    Ground ||--o{ IssueReport : "has_issue"
    Ground ||--o{ Event : "hosts_event"

    Gateway ||--o{ GatewayStatusLog : "reports_status"

    Booking ||--o{ BookingGuest : "includes_guests"
    Booking ||--o{ LockLog : "authorizes_entry"
    Booking ||--o{ JoinRequest : "has_join_requests"
    Booking ||--o{ IssueReport : "related_to"

    Event ||--o{ EventParticipant : "has_participants"
```

---

## 2. Полный реестр таблиц и моделей данных

### 2.1. Модель `User` (Таблица: `users`)
Хранилище учетных записей пользователей: обычные клиенты, учителя/представители школ, тестировщики и администраторы.

| Поле | Тип Prisma | Nullable | Default | Описание |
|---|---|:---:|---|---|
| `id` | `String` | ❌ | `uuid()` | Первичный ключ (UUID v4) |
| `iin` | `String` | ✅ | `null` | Индивидуальный идентификационный номер РК (12 цифр, уникален) |
| `phone_number` | `String` | ✅ | `null` | Номер телефона пользователя в международном формате (уникален) |
| `full_name` | `String` | ❌ | — | Полное имя (ФИО) пользователя |
| `birth_date` | `DateTime` | ✅ | `null` | Дата рождения (рассчитывается по ИИН или вводится вручную) |
| `gender` | `String` | ✅ | `null` | Пол (`male` \| `female`) |
| `role` | `String` | ✅ | `"user"` | Основная роль для обратной совместимости (`client`, `user`, `admin`, `school`) |
| `roles` | `String[]` | ❌ | `["user"]` | Массив ролей пользователя (`admin`, `tester`, `school`, `user`) |
| `is_blocked` | `Boolean` | ❌ | `false` | Флаг административной блокировки учетной записи |
| `is_banned` | `Boolean` | ❌ | `false` | Флаг временного бана (за неявку No-Show или нарушение) |
| `banned_until` | `DateTime` | ✅ | `null` | Срок окончания действия бана пользователя |
| `password_hash` | `String` | ✅ | `null` | Хэш пароля (Bcrypt, rounds=10) |
| `email` | `String` | ✅ | `null` | Подтвержденный адрес электронной почты (уникален) |
| `google_id` | `String` | ✅ | `null` | Идентификатор профиля Google OAuth (уникален) |
| `auth_provider` | `String` | ✅ | `"local"` | Провайдер аутентификации (`local` \| `google`) |
| `pending_email` | `String` | ✅ | `null` | Неподтвержденный новый email при запросе смены |
| `email_verification_code` | `String` | ✅ | `null` | 6-значный цифровой код подтверждения email |
| `email_verification_expires` | `DateTime` | ✅ | `null` | Срок действия кода подтверждения email (10 минут) |
| `reset_password_token` | `String` | ✅ | `null` | Секретный криптографический токен сброса пароля |
| `reset_password_expires` | `DateTime` | ✅ | `null` | Срок действия ссылки сброса пароля (15 минут) |
| `avatar_url` | `String` | ✅ | `null` | Ссылка на аватар пользователя |
| `notify_30min` | `Boolean` | ❌ | `false` | Согласие на получение Web-Push напоминания за 30 мин до слота |
| `push_subscription` | `String` | ✅ | `null` | Сериализованный JSON объект Web Push подписки |
| `created_at` | `DateTime` | ❌ | `now()` | Дата и время создания профиля |

---

### 2.2. Модель `Ground` (Таблица: `grounds`)
Спортивные объекты (футбольные поля, баскетбольные/волейбольные площадки, теннисные корты).

| Поле | Тип Prisma | Nullable | Default | Описание |
|---|---|:---:|---|---|
| `id` | `String` | ❌ | `uuid()` | Первичный ключ площадки |
| `name` | `String` | ❌ | — | Публичное наименование спортивного объекта |
| `type` | `String` | ❌ | — | Вид спорта (`football`, `basketball`, `volleyball`) |
| `address` | `String` | ❌ | — | Фактический адрес расположения площадки |
| `operating_schedule` | `String` | ❌ | — | Режим работы (например, `"08:00 - 23:00"`) |
| `cost_per_hour` | `Float` | ❌ | — | Стоимость аренды за 1 час (в тенге, KZT) |
| `latitude` | `Float` | ❌ | `50.060371` | Географическая широта для карты Leaflet |
| `longitude` | `Float` | ❌ | `72.993374` | Географическая долгота для карты Leaflet |
| `allowed_radius_meters` | `Int` | ❌ | `50` | Радиус геозоны для разрешения открытия замка (метры) |
| `qr_code_token` | `String` | ❌ | — | Уникальный токен на табличке входа для скан-чекина |
| `ttlock_lock_id` | `String` | ❌ | — | Идентификатор контроллера двери в облаке TTLock Cloud |
| `ttlock_mac_address` | `String` | ✅ | `null` | MAC-адрес Bluetooth модуля замка |
| `is_school_court` | `Boolean` | ❌ | `true` | Принадлежность объекта к общеобразовательной школе |
| `school_hours_start` | `String` | ❌ | `"08:00"` | Начало занятий физкультурой (Passage Mode) |
| `school_hours_end` | `String` | ❌ | `"15:00"` | Окончание школьных занятий |
| `school_days` | `String` | ❌ | `"MON_FRI"` | Дни школы (`MON_FRI`, `MON_SAT`, `VACATION`, `OFF`) |
| `rating` | `Float` | ❌ | `0.0` | Средний рейтинг объекта по отзывам (1.0 - 5.0) |
| `created_at` | `DateTime` | ❌ | `now()` | Дата добавления объекта в систему |

---

### 2.3. Модель `Booking` (Таблица: `bookings`)
Слоты резервирования спортивных площадок.

| Поле | Тип Prisma | Nullable | Default | Описание |
|---|---|:---:|---|---|
| `id` | `String` | ❌ | `uuid()` | Первичный ключ брони |
| `ground_id` | `String` | ❌ | — | Внешний ключ площадки -> `grounds.id` (`onDelete: Cascade`) |
| `host_user_id` | `String` | ❌ | — | Организатор/арендатор слота -> `users.id` (`onDelete: Cascade`) |
| `booking_date` | `String` | ❌ | — | Дата слота в формате ISO `YYYY-MM-DD` |
| `start_time` | `String` | ❌ | — | Время начала слота `HH:mm` (например, `"18:00"`) |
| `end_time` | `String` | ❌ | — | Время окончания слота `HH:mm` (например, `"19:00"`) |
| `status` | `String` | ❌ | `"confirmed"` | Статус: `pending`, `confirmed`, `cancelled`, `cancelled_no_show`, `completed` |
| `payment_status` | `String` | ❌ | `"paid"` | Статус оплаты: `unpaid`, `paid`, `refunded` |
| `is_door_opened` | `Boolean` | ❌ | `false` | Зафиксирован ли факт открытия замка по бронированию |
| `is_reminder_sent` | `Boolean` | ❌ | `false` | Отправлено ли Web-Push напоминание за 30 минут |
| `total_price` | `Float` | ❌ | — | Суммарная стоимость слота (KZT) |
| `invite_token` | `String` | ❌ | `uuid()` | Уникальный токен ссылки-приглашения друзей |
| `is_looking_for_players`| `Boolean` | ❌ | `false` | Включен ли публичный статус «Ищу игроков» (Matchmaking) |
| `needed_players_count` | `Int` | ❌ | `0` | Требуемое количество дополнительных игроков |
| `auto_approve_players` | `Boolean` | ❌ | `false` | Автоматическое принятие входящих заявок в матчмейкинге |
| `created_at` | `DateTime` | ❌ | `now()` | Время оформления бронирования |

---

### 2.4. Модель `BookingGuest` (Таблица: `booking_guests`)
Список участников/гостей, присоединившихся к бронированию.

| Поле | Тип Prisma | Nullable | Default | Описание |
|---|---|:---:|---|---|
| `id` | `String` | ❌ | `uuid()` | Первичный ключ гостя |
| `booking_id` | `String` | ❌ | — | Внешний ключ бронирования -> `bookings.id` (`Cascade`) |
| `user_id` | `String` | ❌ | — | Внешний ключ пользователя -> `users.id` (`Cascade`) |
| `type` | `String` | ❌ | — | Тип участия: `invited` (по инвайту) \| `spontaneous_check_in` (по QR) |
| `status` | `String` | ❌ | `"approved"` | Статус: `approved` \| `pending` |
| `checked_in_at` | `DateTime` | ❌ | `now()` | Время чекина на объекте |
| `created_at` | `DateTime` | ❌ | `now()` | Время добавления в состав |

*Уникальный составной ключ:* `@@unique([booking_id, user_id])`

---

### 2.5. Модель `LockLog` (Таблица: `lock_logs`)
Полный аудит всех событий взаимодействия с замками дверей.

| Поле | Тип Prisma | Nullable | Default | Описание |
|---|---|:---:|---|---|
| `id` | `String` | ❌ | `uuid()` | Первичный ключ записи аудита |
| `booking_id` | `String` | ✅ | `null` | Связанное бронирование -> `bookings.id` (`onDelete: SetNull`) |
| `user_id` | `String` | ❌ | — | Инициатор прохода -> `users.id` (`Cascade`) |
| `ground_id` | `String` | ❌ | — | Площадка -> `grounds.id` (`Cascade`) |
| `method` | `String` | ❌ | — | Метод вызова: `app_button` (кнопка в приложении) \| `qr_code` (скан на двери) |
| `unlock_type` | `String` | ❌ | — | Тип разблокировки: `online_cloud`, `offline_passcode`, `offline_ekey` |
| `success` | `Boolean` | ❌ | — | Результат операции открытия (`true`/`false`) |
| `details` | `String` | ✅ | `null` | Дополнительные метаданные (ответ TTLock API или причина ошибки) |
| `created_at` | `DateTime` | ❌ | `now()` | Точное время фиксации прохода |

---

### 2.6. Модель `Gateway` и `GatewayStatusLog`
Мониторинг сетевых аппаратных шлюзов G2 (Wi-Fi/5G шлюзы для связи с замками).

**Таблица `gateways`:**
- `id` (`String`, PK): Уникальный ID шлюза.
- `ground_id` (`String`, FK -> `grounds.id`): Привязанная спортивная площадка.
- `gateway_name` (`String`): Понятное имя шлюза (например, «Шлюз Школа №11»).
- `ttlock_gateway_id` (`String`, Unique): ID шлюза в системе TTLock.
- `status` (`String`, default: `"online"`): Текущий статус соединения (`online` \| `offline`).
- `last_ping_at` (`DateTime`, default: `now()`): Время последней успешной проверки связи.
- `created_at` (`DateTime`, default: `now()`).

**Таблица `gateway_status_logs`:**
- `id` (`String`, PK): Лог статуса.
- `gateway_id` (`String`, FK -> `gateways.id`): Внешний ключ шлюза.
- `status` (`String`): Зафиксированное состояние (`online` \| `offline`).
- `response_raw` (`String`, Nullable): Сырой ответ шлюза.
- `checked_at` (`DateTime`, default: `now()`).

---

### 2.7. Модель `JoinRequest` (Таблица: `join_requests`)
Заявки игроков на присоединение к открытым матчам в рамках матчмейкинга.

| Поле | Тип Prisma | Nullable | Default | Описание |
|---|---|:---:|---|---|
| `id` | `String` | ❌ | `uuid()` | Первичный ключ заявки |
| `booking_id` | `String` | ❌ | — | Бронирование -> `bookings.id` (`Cascade`) |
| `user_id` | `String` | ✅ | `null` | Заявитель -> `users.id` (`onDelete: SetNull`) |
| `user_iin` | `String` | ✅ | `null` | ИИН заявителя |
| `user_name` | `String` | ❌ | — | ФИО заявителя на момент подачи |
| `user_phone` | `String` | ✅ | `null` | Телефон заявителя для связи с хостом |
| `status` | `String` | ❌ | `"PENDING"` | Статус заявки: `PENDING`, `APPROVED`, `REJECTED` |
| `created_at` | `DateTime` | ❌ | `now()` | Время отправки запроса |

---

### 2.8. Модель `Event` и `EventParticipant` (Модуль «Мероприятия и Турниры»)
Официальные спортивные соревнования, кубки и открытые тренировки.

**Таблица `events`:**
- `id` (`String`, PK): UUID мероприятия.
- `title` (`String`): Официальное наименование события.
- `organization` (`String`, Nullable): Организатор (например, «Акимат г. Темиртау»).
- `description` (`String`, Nullable): Описание, регламент, призовой фонд.
- `banner_url` (`String`, Nullable): URL обложки турнира.
- `logo_url` (`String`, Nullable): URL эмблемы соревнований.
- `contact_phone` (`String`): Телефон контактного лица.
- `contact_name` (`String`): ФИО куратора/судьи.
- `date` (`DateTime`): Дата проведения соревнований.
- `start_time` (`String`): Время начала `"HH:mm"`.
- `end_time` (`String`): Время завершения `"HH:mm"`.
- `status` (`String`, default: `"PENDING"`): Статус модерации:
  - `PENDING` — на рассмотрении администрацией;
  - `APPROVED` — одобрено (слот площадки резервируется под мероприятие);
  - `REJECTED` — отклонено администратором;
  - `COMPLETED` — успешно проведено и завершено.
- `invite_code` (`String`, Unique, default: `cuid()`): Публичный код инвайта команд.
- `ground_id` (`String`, FK -> `grounds.id`): Спортивная площадка проведения.
- `organizer_id` (`String`, FK -> `users.id`): Инициатор заявки.
- `created_at`, `updated_at` (`DateTime`).

**Таблица `event_participants`:**
- `id` (`String`, PK): Запись участника.
- `event_id` (`String`, FK -> `events.id`): Мероприятие (`Cascade`).
- `user_id` (`String`, FK -> `users.id`): Пользователь/спортсмен (`Cascade`).
- `joined_at` (`DateTime`, default: `now()`).
- *Составной ключ:* `@@unique([event_id, user_id])`.

---

### 2.9. Модели аналитики, санкций и инцидентов

#### Таблица `venue_daily_stats`:
Суточная агрегированная статистика по площадке для отчетов Акимата.
- `id` (`String`, PK)
- `ground_id` (`String`, FK -> `grounds.id`)
- `date` (`String`, `YYYY-MM-DD`)
- `total_bookings` (`Int`, default: `0`): Всего броней за день.
- `unique_players_count` (`Int`, default: `0`): Уникальных посетителей корта.
- `peak_hours_occupancy` (`Float`, default: `0.0`): Загрузка в пиковые часы (%).
- `off_peak_occupancy` (`Float`, default: `0.0`): Загрузка во внепиковые часы (%).
- `average_team_size` (`Float`, default: `0.0`): Средний размер команды на корте.
- `created_at` (`DateTime`, default: `now()`).
- *Составной уникальный индекс:* `@@unique([ground_id, date])`.

#### Таблица `user_bans`:
Журнал блокировок и штрафов пользователей.
- `id` (`String`, PK)
- `user_id` (`String`, FK -> `users.id`, `Cascade`)
- `ground_id` (`String`, Nullable, FK -> `grounds.id`, `SetNull`)
- `reason` (`String`): Причина бана (например: «No-Show: неявка на оплаченное бронирование»).
- `banned_until` (`DateTime`): Дата и время окончания бана.
- `is_resolved` (`Boolean`, default: `false`): Снят ли бан администратором досрочно.
- `created_at` (`DateTime`, default: `now()`).

#### Таблица `issue_reports`:
Журнал инцидентов, жалоб пользователей и поломок оборудования.
- `id` (`String`, PK)
- `user_id` (`String`, FK -> `users.id`, `Cascade`)
- `ground_id` (`String`, FK -> `grounds.id`, `Cascade`)
- `booking_id` (`String`, Nullable, FK -> `bookings.id`, `SetNull`)
- `message` (`String`): Подробное описание проблемы заявителем.
- `status` (`String`, default: `"NEW"`): Статус обработки: `NEW` \| `IN_PROGRESS` \| `RESOLVED`.
- `created_at`, `updated_at` (`DateTime`).

#### Таблица `reviews`:
Отзывы и рейтинги спортивных площадок.
- `id` (`String`, PK)
- `ground_id` (`String`, FK -> `grounds.id`, `Cascade`)
- `user_id` (`String`, FK -> `users.id`, `Cascade`)
- `rating` (`Int`): Оценка от 1 до 5 звезд.
- `comment` (`String`, Nullable): Текстовый комментарий.
- `created_at` (`DateTime`, default: `now()`).

#### Таблица `push_subscriptions`:
Устройства для отправки браузерных Web-Push уведомлений.
- `id` (`String`, PK)
- `user_id` (`String`, FK -> `users.id`, `Cascade`)
- `endpoint` (`String`, Unique): Уникальный эндпоинт браузера от Google/Apple/Mozilla.
- `p256dh` (`String`): Публичный ключ шифрования клиента.
- `auth` (`String`): Аутентификационный секрет подписки.
- `created_at` (`DateTime`, default: `now()`).

---

## 3. Индексы и стратегии целостности данных

| Таблица | Тип ограничения | Целевые колонки | Назначение |
|---|---|---|---|
| `users` | UNIQUE INDEX | `iin` | Недопущение дублей профилей по одному ИИН РК |
| `users` | UNIQUE INDEX | `phone_number` | Быстрый логин и уникальность учетной записи |
| `users` | UNIQUE INDEX | `email` | Уникальность верифицированного адреса |
| `users` | UNIQUE INDEX | `google_id` | Быстрый поиск при входе через Google OAuth |
| `grounds` | UNIQUE INDEX | `qr_code_token` | Мгновенный поиск площадки по сканированному QR |
| `gateways` | UNIQUE INDEX | `ttlock_gateway_id` | Связка аппаратного шлюза с внешним ID |
| `bookings` | UNIQUE INDEX | `invite_token` | Быстрый поиск слота по инвайт-ссылке друзей |
| `booking_guests` | COMPOSITE UNIQUE | `(booking_id, user_id)` | Предотвращение двойного добавления гостя в слот |
| `venue_daily_stats` | COMPOSITE UNIQUE | `(ground_id, date)` | Гарантия одной записи суточной статистики на день |
| `event_participants`| COMPOSITE UNIQUE | `(event_id, user_id)` | Невозможность вступить в один турнир дважды |
| `events` | UNIQUE INDEX | `invite_code` | Уникальность публичного кода мероприятия |
| `push_subscriptions`| UNIQUE INDEX | `endpoint` | Предотвращение дублирования Web Push токенов |
