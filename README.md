# DukeMeals

**Track what you eat and how fast your food points go, using Duke's real dining menus.**

DukeMeals is a meal, nutrition and food-point tracker for Duke students. You log meals from the actual menus at Duke's dining locations, see your calories and macros for the day, get suggestions for what to eat next, and check whether your food points will last the semester.

**Live app:** https://dukemeals.vercel.app
**Just looking?** Click **Try the demo** on the login page to explore a sample account with no sign-up.

<!-- Add a screenshot or GIF of the dashboard here, e.g. ![DukeMeals dashboard](docs/dashboard.png) -->

![DukeMeals dashboard](docs/dashboard1.png)
![DukeMeals dashboard](docs/dashboard2.png)
![DukeMeals dashboard](docs/dashboard3.png)
Built as the open group project for CS 316 (Introduction to Database Systems) at Duke University, Fall 2026.

---

## Features

- **Meal logging from real menus.** Search 2,600+ menu items from 21 Duke dining locations and log them as breakfast, lunch, dinner or a snack.
- **Daily nutrition overview.** Calories, protein, carbs, fat, fiber, sodium, sugars and saturated fat compared with your daily targets.
- **Personal targets.** Targets are estimated from your age, height, weight, activity level and goal (lose, maintain or gain). You can also set your own calorie goal, or reset it to the recommended one.
- **Food points pacing.** Pick your Duke meal plan, enter your balance, and see whether you're ahead of or behind the recommended spending pace for the semester.
- **"What to eat next" recommendations.** Menu items that fit what you have left today, or a goal such as high protein, low carb, low calorie, high fiber or low sodium.
- **Nutrition trends.** Weekly and monthly averages for calories and protein, counting only days with meals logged.
- **Photo logging.** Snap your plate, and an AI vision model matches what it sees to items on that restaurant's menu, so you can confirm and log them. It can run on Gemini, Claude, or a no-AI demo mode.
- **Meal history.** Review and delete past entries.
- **Try-the-demo account.** A shared sample account that resets to fresh data each time someone opens it.

## Tech stack

| Layer             | Tools                                                                  |
| ----------------- | ---------------------------------------------------------------------- |
| Frontend          | React 19, Vite, Recharts, react-circular-progressbar                   |
| Backend           | Node.js, Express 5, node-postgres (`pg`), Multer                       |
| Database and auth | Supabase (PostgreSQL and Supabase Auth)                                |
| Photo logging     | Google Gemini API or Anthropic Claude API (configurable)               |
| Data collection   | Python and Selenium scraper for Duke NetNutrition                      |
| Hosting           | Vercel: static frontend, with the Express API as a serverless function |

## How it works

```
Browser (React)
   │  logs in with Supabase Auth, then sends the access token with each request
   ▼
Express API (/api/*)          on Vercel, one serverless function (api/index.js)
   │  checks the token with Supabase, then runs SQL with node-postgres
   ▼
Supabase Postgres             items, meal_logs, user_profiles, meal_plans, users
```

- **Authentication.** Sign-up and login happen in the browser with Supabase Auth. Every API route that touches user data checks the user's access token (`middleware/authenticateUser.js`) and only reads or writes that user's own rows.
- **Schema.** `backend/db/create.sql` defines `items` (menu items and nutrition facts), `meal_logs`, `user_profiles`, `meal_plans` and `users`. A trigger copies each new Supabase Auth user into `public.users`.
- **Menu data.** `netnutrition_scrape.py` scrapes Duke's NetNutrition site with Selenium and writes `duke_nutrition.json`, which holds 2,648 items across 21 locations and is loaded into the `items` table.
- **Food points.** The plan totals and semester dates come from Duke Dining's food point chart (`backend/db/data/foodPointChart.csv` and `foodPointChart.js`).

## Project structure

```
dupoints-macros/
├── api/index.js              Vercel entry point (loads the Express app)
├── backend/
│   ├── server.js             Express app and route registration
│   ├── db.js                 Postgres connection pool
│   ├── supabase.js           Supabase client used to check tokens
│   ├── routes/               items, meal-logs, meal-totals, profile, recommendations,
│   │                         spending/schedule, trends, photo-log, demo
│   ├── middleware/           authenticateUser
│   ├── utils/                date helpers and nutrition target math
│   └── db/                   create.sql and food point chart data
├── frontend/
│   └── src/
│       ├── components/       Dashboard, MealHistory, ProfileForm, FoodPointsSection, ...
│       ├── lib/              API helpers, Supabase client, demo login
│       └── styles/
├── netnutrition_scrape.py    Menu scraper
├── duke_nutrition.json       Scraped menu data
└── vercel.json               Build and routing config for Vercel
```

## Running it locally

**Requirements:** Node.js 20 or newer, and a Supabase project with the schema from `backend/db/create.sql` and the menu items loaded.

1. **Clone the repo and install dependencies**

   ```bash
   git clone https://github.com/AFJava/dupoints-macros.git
   cd dupoints-macros
   npm install --prefix backend
   npm install --prefix frontend
   ```

2. **Create `backend/.env`**

   ```
   DATABASE_URL=postgresql://...pooler.supabase.com:6543/postgres
   SUPABASE_URL=https://<project-id>.supabase.co
   SUPABASE_ANON_KEY=sb_publishable_...
   ```

3. **Create `frontend/.env`**

   ```
   VITE_SUPABASE_URL=https://<project-id>.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   VITE_API_URL=http://localhost:3001
   ```

4. **Start both servers** in two terminals:
   ```bash
   cd backend && node server.js      # API on http://localhost:3001
   cd frontend && npm run dev        # app on http://localhost:5173
   ```

Never commit `.env` files. They're already in `.gitignore`.

## Environment variables

**Backend** (`backend/.env` locally, Vercel project settings in production)

| Variable                         | Required     | What it's for                                                                                     |
| -------------------------------- | ------------ | ------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                   | Yes          | Supabase Postgres connection string. Use the **transaction pooler** (port 6543).                  |
| `SUPABASE_URL`                   | Yes          | Supabase project URL, used to verify logins                                                       |
| `SUPABASE_ANON_KEY`              | Yes          | Supabase publishable key                                                                          |
| `PHOTO_PROVIDER`                 | No           | `gemini`, `anthropic` or `demo`. Defaults to `anthropic` if that key is set, otherwise `demo`.    |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | For Gemini   | Photo logging with Google Gemini                                                                  |
| `ANTHROPIC_API_KEY`              | For Claude   | Photo logging with Anthropic Claude                                                               |
| `DEMO_EMAIL`, `DEMO_PASSWORD`    | For the demo | Login for the shared demo account                                                                 |
| `SUPABASE_SERVICE_ROLE_KEY`      | No           | Supabase secret key. Lets the server restore the demo login if a visitor changes it. Server only. |

**Frontend** (`frontend/.env` locally, Vercel project settings in production)

| Variable                        | Required     | What it's for                                                                                 |
| ------------------------------- | ------------ | --------------------------------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`             | Yes          | Supabase project URL                                                                          |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Yes          | Supabase publishable key (safe to expose in the browser)                                      |
| `VITE_API_URL`                  | Locally only | `http://localhost:3001`. Leave it unset on Vercel, so the app calls `/api` on its own domain. |

## Deploying to Vercel

The repo deploys as a single Vercel project. `vercel.json` builds the frontend into `frontend/dist` and sends every `/api/*` request to the Express app in `api/index.js`.

```bash
npm i -g vercel
vercel login
vercel link                      # root directory: ./
vercel env add DATABASE_URL      # repeat for each variable above
vercel                           # preview deploy
vercel --prod                    # production deploy
```

Notes:

- Use Supabase's **transaction pooler** for `DATABASE_URL`. Serverless functions open many connections and quickly hit the session pooler's limit.
- `.vercelignore` keeps local `.env` files out of uploads, so the build only uses the variables set in Vercel.
- `VITE_` variables are baked into the frontend when it's built, so redeploy after changing them.
- Add your production URL in Supabase under **Authentication → URL Configuration**, so sign-up emails redirect to the live site.

## API overview

Every route except `/api/items`, `/api/health`, `/api/db-health` and `/api/demo/start` needs an `Authorization: Bearer <Supabase access token>` header.

| Method and path                                                            | Description                                      |
| -------------------------------------------------------------------------- | ------------------------------------------------ |
| `GET /api/items/all`, `GET /api/items`                                     | Menu items                                       |
| `GET /api/meal-logs` · `POST /api/meal-logs` · `DELETE /api/meal-logs/:id` | The user's meal log                              |
| `GET /api/meal-totals`                                                     | Nutrient totals for a date range                 |
| `GET /api/profile` · `PUT /api/profile` · `PATCH /api/profile/balance`     | Profile, targets and food point balance          |
| `GET /api/recommendations`                                                 | Items that fit the remaining targets or a goal   |
| `GET /api/spending/schedule`                                               | Recommended food point balance over the semester |
| `GET /api/trends`                                                          | Weekly or monthly nutrition averages             |
| `GET /api/photo-log/restaurants` · `POST /api/photo-log/identify`          | Photo logging                                    |
| `POST /api/demo/start`                                                     | Resets the demo account and returns a session    |
| `GET /api/health` · `GET /api/db-health`                                   | Health checks                                    |

## Disclaimer

DukeMeals is a student project and is not affiliated with or endorsed by Duke University or Duke Dining. Menu and nutrition data were scraped from Duke NetNutrition and may be out of date. Nutrition targets are general estimates, not medical advice.
