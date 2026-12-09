# Справочник REST API платформы IGRAEM.KZ

> **Базовый URL:** `https://igraem.kz/api/v1` (локально: `http://localhost:3000/api/v1`)  
> **Формат данных:** `application/json; charset=utf-8`  
> **Авторизация:** Заголовок `Authorization: Bearer <JWT_TOKEN>`

---

## 1. Общие стандарты API

### 1.1. Стандарт структуры ответов
Все ответы API оформлены в едином JSON-формате:

**Успешный ответ (HTTP 200 / 201):**
```json
{
  "success": true,
  "message": "Операция успешно выполнена (опционально)",
  "data": { ... }
}
```

**Ответ с ошибкой (HTTP 400 / 401 / 403 / 404 / 500):**
```json
{
  "success": false,
  "message": "Понятное описание причины ошибки на русском языке"
}
```

---

## 2. Аутентификация, профиль и ИИН

### 2.1. Регистрация нового пользователя
`POST /api/v1/auth/register` (алиас: `/api/v1/users/register`)
- **Доступ:** Публичный
- **Тело запроса:**
```json
{
  "phone_number": "+77081234567",
  "full_name": "Касымов Даурен",
  "password": "SecurePassword123",
  "iin": "950315350123"
}
```
- **Ответ `201 Created`:**
```json
{
  "success": true,
  "message": "Пользователь успешно зарегистрирован",
  "data": {
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "user": {
      "id": "c909177c-c23e-4f5c-89e3-ec69e7893c88",
      "phone_number": "+77081234567",
      "full_name": "Касымов Даурен",
      "iin": "950315350123",
      "roles": ["user"]
    }
  }
}
```
- **Ошибки:** `400 Bad Request` (невалидный ИИН или телефон), `409 Conflict` (телефон или ИИН уже занят).

---

### 2.2. Авторизация (Логин)
`POST /api/v1/auth/login`
- **Доступ:** Публичный
- **Тело запроса:**
```json
{
  "phone_number": "+77001234567",
  "password": "password123"
}
```
*Примечание: вместо `phone_number` можно передавать `email`.*
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "data": {
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "user": {
      "id": "ee8eeaaa-e222-4b2e-80c3-0d1913be5880",
      "phone_number": "+77001234567",
      "full_name": "Администратор Системы",
      "role": "admin",
      "roles": ["admin", "tester", "user"]
    }
  }
}
```
- **Ошибки:** `400 Bad Request`, `401 Unauthorized` (неверный пароль), `403 Forbidden` (аккаунт заблокирован).

---

### 2.3. Вход через Google OAuth
`POST /api/v1/auth/google`
- **Доступ:** Публичный
- **Тело запроса:**
```json
{
  "idToken": "eyJhbGciOiJSUzI1NiIsImtpZCI6IjFk..."
}
```
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "data": {
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "isNewUser": false,
    "user": {
      "id": "fe683d5b-985f-4bd8-8bfb-b3dc6cf411ba",
      "email": "user@gmail.com",
      "full_name": "Родион",
      "roles": ["user"]
    }
  }
}
```

---

### 2.4. Получение профиля текущего пользователя
`GET /api/v1/auth/me`
- **Доступ:** Авторизованный (`Bearer <token>`)
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "data": {
    "id": "ee8eeaaa-e222-4b2e-80c3-0d1913be5880",
    "full_name": "Администратор Системы",
    "phone_number": "+77001234567",
    "iin": "900101300123",
    "email": "anton@igraem.kz",
    "roles": ["admin", "tester", "user"],
    "notify_30min": true,
    "is_banned": false
  }
}
```
- **Ошибки:** `401 Unauthorized` (отсутствует или просрочен токен).

---

### 2.5. Отправка кода верификации нового Email
`POST /api/v1/user/send-email-verification` (алиас: `/api/v1/auth/send-email-verification`)
- **Доступ:** Авторизованный
- **Тело запроса:**
```json
{
  "email": "new.email@igraem.kz"
}
```
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "message": "Код подтверждения отправлен на почту new.email@igraem.kz"
}
```

---

### 2.6. Подтверждение Email кодом
`POST /api/v1/user/verify-email` (алиас: `/api/v1/auth/verify-email`)
- **Доступ:** Авторизованный
- **Тело запроса:**
```json
{
  "code": "849201"
}
```
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "message": "Email успешно подтвержден и сохранен в профиле"
}
```
- **Ошибки:** `400 Bad Request` (неверный или просроченный код).

---

### 2.7. Привязка / Обновление ИИН
`PATCH /api/v1/user/iin` (алиас: `POST /api/v1/user/iin`)
- **Доступ:** Авторизованный
- **Тело запроса:**
```json
{
  "iin": "980712350444"
}
```
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "message": "ИИН успешно верифицирован и сохранен"
}
```
- **Ошибки:** `400 Bad Request` (ошибка контрольной суммы ИИН), `409 Conflict` (ИИН уже зарегистрирован).

---

### 2.8. Запрос на сброс пароля (Забыли пароль)
`POST /api/v1/auth/forgot-password`
- **Доступ:** Публичный
- **Тело запроса:**
```json
{
  "email": "user@example.com"
}
```
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "message": "Если пользователь с таким email существует, на него отправлена ссылка для сброса пароля"
}
```

---

### 2.9. Установка нового пароля по токену
`POST /api/v1/auth/reset-password`
- **Доступ:** Публичный
- **Тело запроса:**
```json
{
  "token": "4a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d",
  "new_password": "NewSecretPassword2026!"
}
```
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "message": "Пароль успешно обновлен. Теперь вы можете войти в систему с новым паролем."
}
```

---

### 2.10. Утилита валидации ИИН РК
`POST /api/v1/iin/validate`
- **Доступ:** Публичный
- **Тело запроса:** `{"iin": "900101300123"}`
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "data": {
    "isValid": true,
    "birthDate": "1989-09-18T00:00:00.000Z",
    "gender": "male"
  }
}
```

---

## 3. Спортивные площадки и расписание

### 3.1. Каталог всех площадок
`GET /api/v1/grounds`
- **Доступ:** Публичный
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "data": [
    {
      "id": "e5b8...-field",
      "name": "Спортивная площадка Школа №11 (Футбольное поле)",
      "type": "football",
      "address": "г. Темиртау, Школа №11",
      "operating_schedule": "08:00 - 23:00",
      "cost_per_hour": 10000,
      "latitude": 50.060371,
      "longitude": 72.993374,
      "rating": 4.9,
      "is_school_court": true,
      "school_hours_start": "08:00",
      "school_hours_end": "15:00",
      "school_days": "MON_FRI"
    }
  ]
}
```

---

### 3.2. Поиск доступных площадок с фильтрацией слотов
`GET /api/v1/grounds/available?date=YYYY-MM-DD&slots=18:00-19:00,19:00-20:00&type=football`
- **Доступ:** Публичный
- **Логика фильтрации:** Частичное совпадение (OR / Intersect) — площадка попадает в выдачу, если свободен хотя бы один из выбранных слотов.

---

### 3.3. Получение занятых интервалов площадки
`GET /api/v1/grounds/:id/slots?date=YYYY-MM-DD` (алиас: `/api/v1/bookings/occupied`)
- **Доступ:** Публичный
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "data": {
    "occupiedSlots": [
      { "start": "08:00", "end": "15:00", "reason": "Школьные занятия (Passage Mode)" },
      { "start": "18:00", "end": "19:00", "reason": "Бронирование #b8a1" },
      { "start": "10:00", "end": "14:00", "reason": "Турнир: Кубок школ г.Темиртау" }
    ],
    "isSchoolCourt": true,
    "schoolSchedule": {
      "start": "08:00",
      "end": "15:00",
      "days": "MON_FRI"
    }
  }
}
```

---

### 3.4. Поиск площадки по QR-токену
`GET /api/v1/grounds/qr/:qr_code_token`
- **Доступ:** Публичный
- **Ответ `200 OK`:** Возвращает детальную карточку площадки для мгновенного бронирования или спонтанного чекина.

---

### 3.5. Оставить отзыв о площадке
`POST /api/v1/grounds/:id/reviews`
- **Доступ:** Авторизованный
- **Тело запроса:** `{"rating": 5, "comment": "Отличное газонное покрытие и яркое освещение!"}`
- **Ответ `201 Created`:** `{ "success": true, "data": { ... } }`

---

## 4. Бронирования и матчмейкинг

### 4.1. Создание бронирования
`POST /api/v1/bookings`
- **Доступ:** Авторизованный
- **Тело запроса:**
```json
{
  "ground_id": "e5b8...-field",
  "booking_date": "2026-10-20",
  "start_time": "18:00",
  "end_time": "19:00",
  "is_looking_for_players": true,
  "needed_players_count": 4,
  "auto_approve_players": false
}
```
- **Ответ `201 Created`:**
```json
{
  "success": true,
  "data": {
    "id": "b182f451-9310-410a-b280-5a3d729a8a10",
    "ground_id": "e5b8...-field",
    "booking_date": "2026-10-20",
    "start_time": "18:00",
    "end_time": "19:00",
    "status": "confirmed",
    "payment_status": "paid",
    "total_price": 10000,
    "invite_token": "a1c2e3g4-...",
    "is_door_opened": false
  }
}
```
- **Ошибки:** `400 Bad Request` (слот уже занят или попадает на уроки школы), `403 Forbidden` (пользователь оштрафован/забанен).

---

### 4.2. Мои активные бронирования
`GET /api/v1/bookings/my` (или `/api/v1/bookings/my-active`)
- **Доступ:** Авторизованный
- **Ответ `200 OK`:** Список предстоящих и текущих броней пользователя, включая список гостей и флаг доступности кнопки открытия двери.

---

### 4.3. Отмена бронирования
`POST /api/v1/bookings/:id/cancel` (алиас: `DELETE /api/v1/bookings/:id`)
- **Доступ:** Автор брони (Host) или Администратор
- **Ответ `200 OK`:** `{ "success": true, "message": "Бронирование успешно отменено" }`

---

### 4.4. Продление текущего бронирования
`POST /api/v1/bookings/:id/extend`
- **Доступ:** Автор брони (Host)
- **Тело запроса:** `{"durationMinutes": 60}`
- **Ответ `200 OK`:** Бронь продлевается, если следующий слот не занят.

---

### 4.5. Завершить бронирование досрочно
`POST /api/v1/bookings/:id/complete` (алиас: `/finish`)
- **Доступ:** Автор брони (Host)
- **Ответ `200 OK`:** Слот освобождается досрочно.

---

### 4.6. Приглашение друзей по инвайт-ссылке
- `GET /api/v1/invitations/:token` — Получение данных слота по инвайт-токену (Публичный).
- `POST /api/v1/invitations/:token/accept` — Присоединение авторизованного пользователя к матчу в качестве гостя (`BookingGuest`).

---

### 4.7. Матчмейкинг: открытые слоты («Ищу игроков»)
`GET /api/v1/matchmaking/open` (алиас: `/api/v1/bookings/open-matchmaking`)
- **Доступ:** Публичный
- **Ответ `200 OK`:** Лента активных слотов, авторы которых ищут дополнительных участников.

---

### 4.8. Подача заявки на присоединение к матчу
`POST /api/v1/matchmaking/join-requests` (алиас: `/api/v1/join-requests`)
- **Доступ:** Авторизованный
- **Тело запроса:** `{"booking_id": "b182f451..."}`
- **Ответ `201 Created`:** `{ "success": true, "message": "Заявка отправлена организатору" }`

---

### 4.9. Одобрение / Отклонение заявки игрока организатором
- `POST /api/v1/join-requests/:id/approve`
- `POST /api/v1/join-requests/:id/reject`
- **Доступ:** Только создатель брони (Host)

---

## 5. Управление замками и контроль доступа (TTLock)

### 5.1. Открытие замка кнопкой в приложении
`POST /api/v1/locks/open` (алиасы: `/api/v1/locks/unlock`, `/api/v1/open-door`)
- **Доступ:** Авторизованный (пользователь с активной бронью, либо `school`/`admin`)
- **Тело запроса:**
```json
{
  "ground_id": "e5b8...-field",
  "booking_id": "b182f451...",
  "user_latitude": 50.060371,
  "user_longitude": 72.993374
}
```
- **Ответ `200 OK` (Онлайн-шлюз):**
```json
{
  "success": true,
  "mode": "online_cloud",
  "message": "Замок успешно открыт через облачный шлюз TTLock"
}
```
- **Ответ `200 OK` (Оффлайн-режим при сбое связи):**
```json
{
  "success": true,
  "mode": "offline_passcode",
  "message": "Связь со шлюзом отсутствует. Активирован резервный автономный режим!",
  "offlinePasscode": "729481"
}
```
- **Ошибки:** `403 Forbidden` (время слота еще не наступило или закончилось).

---

### 5.2. Открытие замка по QR-коду на двери
`POST /api/v1/locks/unlock-qr`
- **Доступ:** Авторизованный
- **Тело запроса:**
```json
{
  "qr_token": "QR_SCHOOL11_FOOTBALL",
  "latitude": 50.060371,
  "longitude": 72.993374
}
```
- **Ответ `200 OK`:** Разблокировка замка при наличии активного бронирования на данный объект.

---

### 5.3. Принудительное открытие замка (Force Unlock)
`POST /api/v1/admin/locks/force-unlock` (алиас: `/api/v1/locks/force-unlock`)
- **Доступ:** Только роли `admin` или `school`
- **Тело запроса:**
```json
{
  "ground_id": "e5b8...-field",
  "lock_id": "12345678"
}
```
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "message": "Принудительное открытие замка успешно выполнено (права школы/администратора)"
}
```
- **Ошибки:** `403 Forbidden` (обычным пользователям доступ закрыт).

---

### 5.4. Проверка статуса замка
`GET /api/v1/locks/status` (алиас: `/api/v1/locks/:lockId/status`)
- **Доступ:** Публичный / Авторизованный
- **Ответ `200 OK`:**
```json
{
  "lockId": 12345678,
  "name": "Школа №11 (Замок 12345678)",
  "isOnline": true,
  "electricQuantity": 85,
  "state": "LOCKED",
  "wifiGateway": "ONLINE",
  "lastSync": "2026-10-16T04:00:00.000Z"
}
```

---

## 6. Мероприятия и турниры (Feature Flag: `events_tournaments`)

### 6.1. Подача заявки на проведение мероприятия
`POST /api/v1/events/apply`
- **Доступ:** Авторизованный (требуется роль `tester` или `admin`)
- **Тело запроса:**
```json
{
  "title": "Кубок школы №11 по мини-футболу",
  "organization": "Молодежное крыло г.Темиртау",
  "description": "Турнир между любительскими командами района",
  "contact_name": "Ивкин Александр",
  "contact_phone": "+77771234567",
  "ground_id": "e5b8...-field",
  "date": "2026-10-25",
  "start_time": "10:00",
  "end_time": "14:00"
}
```
- **Ответ `201 Created`:** Статус `PENDING`. Заявка поступает на модерацию.

---

### 6.2. Список утвержденных турниров
`GET /api/v1/events/approved`
- **Доступ:** Публичный
- **Ответ `200 OK`:** Массив мероприятий со статусом `APPROVED`.

---

### 6.3. Детали мероприятия
`GET /api/v1/events/:id`
- **Доступ:** Публичный
- **Ответ `200 OK`:** Подробная карточка события, организатор, список команд/участников (`participants`).

---

### 6.4. Вступить в мероприятие
`POST /api/v1/events/:id/join`
- **Доступ:** Авторизованный (`tester` или `admin`)
- **Ответ `200 OK`:** `{ "success": true, "message": "Вы успешно зарегистрировались в качестве участника" }`

---

## 7. Модерация и панель администратора

### 7.1. Реестр мероприятий с KPI-счетчиками
`GET /api/v1/admin/events?status=all&page=1&limit=20`
- **Доступ:** Роли `admin` или `tester`
- **Ответ `200 OK`:**
```json
{
  "success": true,
  "counts": {
    "total": 5,
    "pending": 1,
    "approved": 3,
    "rejected": 1,
    "completed": 0
  },
  "data": [
    {
      "id": "e0bdfebc-d9f0-4b56-9f1d-fb014c3ce737",
      "title": "Кубок среди средних школ г.Темирау",
      "status": "PENDING",
      "organization": "Акимат г.Темиртау",
      "contact_name": "Администратор Системы",
      "contact_phone": "+77001234567",
      "ground": { "name": "Школа №11" }
    }
  ],
  "pagination": { "total": 5, "page": 1, "limit": 20, "totalPages": 1 }
}
```

---

### 7.2. Модерация мероприятия (Смена статуса, перенос)
`PATCH /api/v1/admin/events/:id` (алиас: `PUT`)
- **Доступ:** Роли `admin` или `tester`
- **Тело запроса:**
```json
{
  "status": "APPROVED",
  "ground_id": "e5b8...-field",
  "banner_url": "https://igraem.kz/uploads/banner.jpg"
}
```
- **Ответ `200 OK`:** Мероприятие обновлено, слот заблокирован для других пользователей.

---

### 7.3. Управление ролями пользователей
`PATCH /api/v1/admin/users/:id/roles` (алиас: `/api/v1/admin/users/:id/role`)
- **Доступ:** Только `admin`
- **Тело запроса:**
```json
{
  "roles": ["admin", "tester", "school"]
}
```
- **Ответ `200 OK`:** `{ "success": true, "message": "Роли пользователя успешно обновлены" }`

---

### 7.4. Блокировка и снятие бана пользователя
- `POST /api/v1/admin/users/:userId/ban` — Наложение штрафного бана (`{"reason": "Нарушение правил", "hours": 48}`).
- `POST /api/v1/admin/users/:userId/unban` — Досрочное снятие бана.

---

### 7.5. Аналитика и отчет для Акимата
`GET /api/v1/admin/analytics/akimat`
- **Доступ:** Только `admin`
- **Ответ `200 OK`:** Агрегированные метрики: общее число часов занятий спортом, уникальные граждане, средняя загрузка кортов, статистика школьного и вечернего времени.

---

## 8. Жалобы и инциденты

### 8.1. Отправка жалобы пользователем
`POST /api/v1/issues`
- **Доступ:** Авторизованный
- **Тело запроса:**
```json
{
  "ground_id": "e5b8...-field",
  "message": "Повреждена сетка на футбольных воротах с северной стороны"
}
```
- **Ответ `201 Created`:** `{ "success": true, "message": "Спасибо! Сообщение о проблеме отправлено администрации" }`

---

### 8.2. Реестр инцидентов для администрации
`GET /api/v1/admin/issues?status=NEW`
- **Доступ:** Только `admin`
- **Обновление статуса:** `PATCH /api/v1/admin/issues/:id` (`{"status": "RESOLVED"}`)
