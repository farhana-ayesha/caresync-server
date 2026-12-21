# CareSync Server

Backend REST API for **CareSync** — a telehealth and specialist care booking platform connecting patients, doctors/clinics (operators) and administrators.

> This README is expanded as milestones are completed (authentication, payments, AI assistant, seed credentials and deployment details are added later).

## Tech Stack

- Node.js + Express 5 + TypeScript (strict)
- MongoDB Atlas + Mongoose
- JWT authentication in HttpOnly cookies (M2)
- SSLCommerz Sandbox payments (M6)
- Google Gemini AI assistant (M9)

## Getting Started

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy the example environment file and adjust values:

   ```bash
   copy .env.example .env
   ```

3. Run the development server:

   ```bash
   npm run dev
   ```

   The API starts on `http://localhost:5000`.

4. Check health:

   ```bash
   curl http://localhost:5000/api/health
   ```

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start the API in watch mode with `tsx` |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run start` | Run the compiled server |
| `npm run typecheck` | Type-check without emitting files |
| `npm run seed` | Seed the database (added in M2) |
| `npm test` | Run integration tests (added with M2+) |

## Project Structure

```
src/
  config/       Environment validation and database connection
  lib/          Shared helpers (API response envelope, errors)
  middleware/   Error handling and request guards
  routes/       Express route modules (mounted under /api)
  app.ts        Express application factory
  index.ts      Server entry point
```

## API Conventions

- Base path: `/api`
- Success: `{ "success": true, "message": "...", "data": ..., "meta"?: {...} }`
- Error: `{ "success": false, "message": "...", "code": "...", "errors"?: [...] }`
- All API responses send `Cache-Control: no-store`.

## License

Private project built for educational purposes.
