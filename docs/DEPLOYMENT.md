# Руководство по развертыванию, конфигурации и обслуживанию (Deployment Guide)

> **Проект:** IGRAEM.KZ  
> **Окружение:** Docker / Linux (Ubuntu 22.04 LTS / Debian 12 / Alpine)  
> **СУБД:** PostgreSQL 16 Alpine  
> **Оркестрация:** Docker Compose v2

---

## 1. Реестр переменных окружения (.env)

Конфигурация приложения управляется через переменные окружения, считываемые из файла `.env` в корне проекта.

| Переменная | Обязательная | Значение по умолчанию | Описание и формат |
|---|:---:|---|---|
| `PORT` | ❌ | `3000` | Сетевой порт HTTP-сервера Node.js |
| `TZ` | ❌ | `"Asia/Almaty"` | Системный часовой пояс (Казахстан, UTC+5) |
| `DATABASE_URL` | ✅ | `postgresql://postgres:postgrespassword@db:5432/sharing_ploshadka_db?schema=public` | Строка подключения к PostgreSQL через Prisma ORM |
| `JWT_SECRET` | ✅ | `super-secret-jwt-key-...` | Секретный ключ подписи JWT токенов пользователей |
| `JWT_EXPIRES_IN` | ❌ | `"7d"` | Время жизни сессионного токена (например, `7d`, `24h`) |
| `TTLOCK_MOCK` | ❌ | `false` | Режим симуляции замка (`true` — для тестов без оборудования) |
| `TTLOCK_LOCK_ID` | ✅ | `"12345678"` | Числовой идентификатор замка двери в облаке TTLock |
| `TTLOCK_MAC_ADDRESS` | ❌ | `"00:00:00:00:00:00"` | MAC-адрес Bluetooth модуля замка на объекте |
| `TTLOCK_CLIENT_ID` | ✅ | `"your_ttlock_client_id"` | Client ID приложения из кабинета разработчика TTLock |
| `TTLOCK_CLIENT_SECRET`| ✅ | `"your_ttlock_client_secret"` | Client Secret приложения TTLock |
| `TTLOCK_ACCESS_TOKEN` | ❌ | `""` | Статический токен доступа (если не используется автологин) |
| `TTLOCK_USERNAME` | ✅ | `"ttlock_admin@example.com"` | Логин мастер-аккаунта инженера в приложении TTLock |
| `TTLOCK_PASSWORD` | ✅ | `"your_ttlock_password"` | Мастер-пароль аккаунта TTLock |
| `TTLOCK_PASSWORD_MD5`| ❌ | *Авторасчет из MD5* | MD5-хэш пароля в нижнем регистре (для OAuth2) |
| `TTLOCK_API_URL` | ❌ | `"https://api.ttlock.com"`| Базовый URL облака TTLock (`euapi` / `api`) |
| `CRON_GATEWAY_MONITOR`| ❌ | `"*/3 * * * *"` | Расписание проверки шлюзов |
| `VAPID_PUBLIC_KEY` | ❌ | `your_vapid_public_key` | Публичный ключ VAPID для браузерных Push-уведомлений |
| `VAPID_PRIVATE_KEY` | ❌ | `your_vapid_private_key` | Приватный ключ VAPID для подписи серверных уведомлений |
| `VAPID_SUBJECT` | ❌ | `"mailto:support@igraem.kz"` | Контактный email администратора Web Push |
| `RESEND_API_KEY` | ✅ | `""` | API ключ сервиса отправки транзакционных писем Resend |
| `EMAIL_FROM` | ❌ | `"IGRAEM.KZ <noreply@igraem.kz>"` | Имя и обратный адрес отправителя писем |
| `FRONTEND_URL` | ❌ | `"https://igraem.kz"` | Публичный адрес клиентского веб-приложения |
| `GOOGLE_CLIENT_ID` | ❌ | `""` | Client ID для авторизации через Google Sign-In |
| `GOOGLE_CLIENT_SECRET`| ❌ | `""` | Секрет приложения Google OAuth 2.0 |

---

## 2. Архитектура Docker Compose

Развертывание системы осуществляется через декларативный файл [`docker-compose.yml`](file:///C:/Users/user/.gemini/antigravity/scratch/igraem.kz-main/docker-compose.yml), состоящий из двух изолированных контейнеров:

```mermaid
graph LR
    subgraph Docker Network: default
        AppContainer["sports_ground_app (Node.js/TypeScript + Vite SPA)<br>Port: 3000"]
        DBContainer["sports_ground_db (PostgreSQL 16 Alpine)<br>Port: 5432"]
        Volume[("Volume: postgres_data")]
    end

    Host["Host System / Nginx Reverse Proxy"] -->|":3000"| AppContainer
    AppContainer -->|"Internal TCP 5432"| DBContainer
    DBContainer --- Volume
```

### 2.1. Контейнер базы данных (`sports_ground_db`):
- Образ: `postgres:16-alpine`.
- Хранилище: Именованный Docker volume `postgres_data`, примонтированный в `/var/lib/postgresql/data`. Данные сохраняются при перезапусках и пересборках.
- Healthcheck: Регулярная проверка доступности через утилиту `pg_isready`:
  ```yaml
  healthcheck:
    test: ["CMD-SHELL", "pg_isready -U postgres -d sharing_ploshadka_db"]
    interval: 5s
    timeout: 5s
    retries: 5
  ```

### 2.2. Контейнер приложения (`sports_ground_app`):
- Сборка на базе оптимизированного многослойного [`Dockerfile`](file:///C:/Users/user/.gemini/antigravity/scratch/igraem.kz-main/Dockerfile):
  * **Слой 1 (Система):** `node:20-alpine` + `openssl`.
  * **Слой 2 (Кэш бэкенда):** `package*.json`, `prisma/schema.prisma` -> `npm ci` + `npx prisma generate`.
  * **Слой 3 (Кэш фронтенда):** `client/package*.json` -> `cd client && npm ci`.
  * **Слой 4 (Компиляция):** `src/` -> `tsc` бэкенда + `client/` -> `vite build` фронтенда.
- Автоматическая синхронизация схемы БД при старте:  
  `CMD ["sh", "-c", "npx prisma db push --accept-data-loss=false --skip-generate && npm start"]`

---

## 3. Пошаговые инструкции по сборке и запуску

### 3.1. Клонирование и подготовка окружения
```bash
# 1. Клонируйте репозиторий проекта
git clone https://github.com/your-org/igraem.kz.git
cd igraem.kz

# 2. Создайте файл переменных окружения на основе шаблона
cp .env.example .env

# 3. Отредактируйте .env, указав боевые ключи TTLock и Resend
nano .env
```

### 3.2. Первый запуск через Docker Compose
```bash
# Сборка образов и запуск контейнеров в фоновом режиме (-d)
docker-compose up -d --build

# Проверка статуса запущенных контейнеров
docker-compose ps
```

Вывод команды должен подтвердить рабочий статус (`healthy` / `Up`):
```
NAME                IMAGE                 COMMAND                  SERVICE   STATUS                    PORTS
sports_ground_app   igraemkz-main-app     "sh -c 'npx prisma d…"   app       Up (healthy)              0.0.0.0:3000->3000/tcp
sports_ground_db    postgres:16-alpine    "docker-entrypoint.s…"   db        Up (healthy)              0.0.0.0:5432->5432/tcp
```

### 3.3. Просмотр логов в реальном времени
```bash
# Логи приложения (контроллеры, IoT разблокировка, cron воркеры)
docker-compose logs -f app

# Логи базы данных
docker-compose logs -f db
```

---

## 4. Инициализация базы данных и сидирование (Seeds)

При первичном запуске база данных автоматически синхронизирует структуру таблиц через `prisma db push`. Для наполнения системы базовыми площадками и учетными записями администраторов выполните сидирование:

```bash
# Вызов скрипта prisma/seed.ts внутри контейнера приложения
docker exec sports_ground_app npm run prisma:seed
```

### Что создается сидом [`prisma/seed.ts`](file:///C:/Users/user/.gemini/antigravity/scratch/igraem.kz-main/prisma/seed.ts):
1. **Администратор системы:**  
   - Имя: Администратор Системы  
   - Телефон: `+77001234567` | ИИН: `900101300123`  
   - Роль: `admin` (пароль по умолчанию: `password123`)
2. **Спортивная площадка Школы №11 (Футбольное поле):**  
   - Координаты: `50.060371, 72.993374`  
   - Привязанный замок TTLock: ID `12345678`, MAC `00:00:00:00:00:00`  
   - Режим школы: `08:00 - 15:00` (Passage Mode)
3. **Спортивная площадка Школы №11 (Баскетбольная площадка):**  
   - Расписание, геозона 50м и QR-токены для мгновенного чекина.

---

## 5. Регламент резервного копирования и восстановления PostgreSQL

### 5.1. Ручное создание резервной копии
```bash
# Создание сжатого SQL-дампа базы данных
docker exec -t sports_ground_db pg_dump -U postgres -d sharing_ploshadka_db | gzip > backup_$(date +%Y%m%d_%H%M%S).sql.gz

# Проверка размера созданного бэкапа
ls -lh backup_*.sql.gz
```

### 5.2. Автоматическое резервное копирование по расписанию (Cron на хосте)
Для настройки еженощного бэкапа в **03:00 ночи** добавьте задачу в планировщик хост-системы:

```bash
# Откройте crontab
crontab -e

# Добавьте следующую строку:
0 3 * * * /bin/bash -c "docker exec -t sports_ground_db pg_dump -U postgres -d sharing_ploshadka_db | gzip > /var/backups/igraem_kz/db_$(date +\%Y\%m\%d_\%H\%M\%S).sql.gz && find /var/backups/igraem_kz -name '*.sql.gz' -mtime +30 -delete"
```
*Политика хранения (Retention Policy):* бэкапы старше 30 дней автоматически удаляются для экономии дискового пространства.

### 5.3. Восстановление базы данных из резервной копии
```bash
# 1. Распакуйте архив бэкапа
gunzip -c backup_20261016_030000.sql.gz > restore.sql

# 2. Скопируйте файл восстановления в контейнер базы данных
docker cp restore.sql sports_ground_db:/tmp/restore.sql

# 3. Восстановите таблицы и данные
docker exec -it sports_ground_db psql -U postgres -d sharing_ploshadka_db -f /tmp/restore.sql

# 4. Удалите временный файл
docker exec -it sports_ground_db rm /tmp/restore.sql
```

---

## 6. Мониторинг здоровья и диагностика неполадок (Troubleshooting)

### 6.1. Диагностика соединения с замком TTLock:
Если мобильное приложение выдает ошибку при нажатии «Открыть замок»:
1. Проверьте статус шлюза в админке или через API:
   ```bash
   curl -s http://localhost:3000/api/v1/locks/status | jq .
   ```
2. Проверьте логи авторизации в облаке TTLock:
   ```bash
   docker exec sports_ground_app grep -i "TTLock" /proc/1/fd/1
   ```
3. Если шлюз физически отключен, убедитесь, что приложение успешно выдало пользователю резервный `offlinePasscode`.

### 6.2. Проверка состояния подключений к PostgreSQL:
```bash
docker exec -it sports_ground_db psql -U postgres -d sharing_ploshadka_db -c "SELECT count(*) FROM pg_stat_activity;"
```

### 6.3. Быстрый перезапуск контейнеров без потери данных:
```bash
docker-compose restart app
```
