# Urdu Rent Space - Full Stack Rental Marketplace

A comprehensive bilingual (English/Urdu) rental marketplace platform for Pakistan, supporting multiple categories including properties, vehicles, clothes, equipment, services, and more.

## 🚀 Project Structure

```
mudassir/
├── urdu-rent-space/           # Frontend (React + TypeScript + Vite)
└── urdu-rent-space-backend/   # Backend (Node.js + Express + MongoDB)
```

## 📋 Prerequisites

- **Node.js** >= 16.0.0
- **npm** or **yarn**
- **MongoDB** (local or cloud)
- **Redis** (optional, for sessions/caching)

## 🛠️ Development Setup

### Local Development

#### Backend Setup
```bash
cd urdu-rent-space-backend
npm install
cp .env.example .env
# Edit .env with your configuration
npm run dev
```

#### Frontend Setup
```bash
cd urdu-rent-space
npm install
cp .env.example .env
# Edit .env with your configuration
npm run dev
```

The frontend will run on `http://localhost:5173` and backend on `http://localhost:5000`.

### Run with Docker

A one-command alternative to the two terminals above — no local MongoDB or
matching Node version needed. See `docs/docker/` for the full dockerization
plan; this is the quick reference.

```bash
cp .env.example .env
cp urdu-rent-space-backend/.env.example urdu-rent-space-backend/.env
docker compose up --watch
```

The app is then at `http://localhost:8080`, proxying `/api` and `/socket.io`
to the API — same-origin, like production. A backend source edit restarts
the API in a couple of seconds; a frontend edit hot-reloads in the browser;
adding a dependency triggers an automatic rebuild of that service.

Other useful commands:

```bash
docker compose down              # stop (keeps the Mongo volume)
docker compose down -v           # stop and reset the local database
docker compose logs -f api       # tail one service's logs
docker compose exec api sh       # shell into the API container
docker compose exec mongo mongosh -u root -p   # Mongo shell (see .env for the password)
docker compose run --rm api npm run seed       # one-off script in the API image

docker compose --profile tools up -d   # adds mongo-express at http://localhost:8081

# Lint the production compose config locally, without running it:
docker compose -f compose.yaml -f compose.prod.yaml config
```

If Compose Watch isn't available on your Docker version, see
`docs/docker/06-compose-local-dev.md` for the bind-mount fallback.

## 🚀 Deployment

- **Frontend**: Vercel (`urdu-rent-space/vercel.json` handles SPA rewrites)
- **Backend**: Render (`.github/workflows/keep-alive.yml` pings it on a schedule to keep it awake)

## 🏗️ Architecture

### System Architecture
```
┌──────────────┐  ┌───────────────┐
│   Frontend   │  │    Backend    │
│  React SPA   ├──►  Express API  │
│  (Vercel)    │  │   (Render)    │
└──────────────┘  └───────┬───────┘
                          │
                  ┌───────┴────────┐
                  │                │
          ┌───────▼──────┐  ┌──────▼────────┐
          │   MongoDB    │  │     Redis     │
          │  (Database)  │  │    (Cache)    │
          └──────────────┘  └───────────────┘
```

### Tech Stack

**Frontend:**
- React 18 + TypeScript
- Vite (build tool)
- TailwindCSS + Shadcn/ui
- React Query (data fetching)
- React Router (routing)
- Stripe (payments)

**Backend:**
- Node.js + Express
- MongoDB + Mongoose
- Redis (sessions/cache)
- JWT (authentication)
- Socket.io (real-time)
- Cloudinary (file upload)
- Stripe (payments)
- Twilio (SMS)

## 🔧 Configuration

### Environment Variables

#### Backend (.env)
```env
NODE_ENV=production
PORT=5000
MONGODB_URI=mongodb://...
JWT_SECRET=your-secret
CLOUDINARY_CLOUD_NAME=...
STRIPE_SECRET_KEY=sk_...
EMAIL_HOST=smtp.gmail.com
TWILIO_ACCOUNT_SID=...
```

#### Frontend (.env)
```env
VITE_API_BASE_URL=http://localhost:5000/api/v1
VITE_STRIPE_PUBLISHABLE_KEY=pk_test_...
```

## 📊 Features

### Core Features
- ✅ Bilingual support (English & Urdu with RTL)
- ✅ Multi-category rental marketplace
- ✅ User authentication (email/phone + OTP)
- ✅ Listing management (CRUD)
- ✅ Booking system
- ✅ Payment integration (Stripe, JazzCash, Easypaisa)
- ✅ User verification (email, phone, ID, biometric)
- ✅ Review & rating system
- ✅ Real-time messaging
- ✅ Subscription plans
- ✅ Admin dashboard
- ✅ Location-based search

### Security Features
- Helmet (HTTP headers)
- Rate limiting
- XSS protection
- MongoDB sanitization
- CORS configuration
- JWT authentication
- Cookie-based sessions

## 🧪 Testing

```bash
# Backend tests
cd urdu-rent-space-backend
npm test

# Frontend tests
cd urdu-rent-space
npm test
```

## 📈 Monitoring

### Health Checks

- Backend: `GET /api/v1/health`

## 🔐 Security Considerations

1. **Never commit secrets** to version control
2. Use **environment variables** for sensitive data
3. Enable **HTTPS/TLS** in production
4. Use **secret management** for production credentials
5. Enable **audit logging**
6. Regular **security updates**

## 📝 License

MIT

## 👥 Contributors

Urdu Rent Space Team

## 📞 Support

For issues or questions, please contact the development team.

---

**Built with ❤️ for the Pakistani market**
