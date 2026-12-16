# ResQRoute

**Tagline:** *Every Second Matters. Every Life Counts.*

ResQRoute is an AI-powered ambulance tracking and emergency management platform connecting **Customers**, **Ambulance Drivers**, and **Administrators** with real-time GPS tracking, digital map routing (Leaflet + OpenStreetMap), and **Explainable Artificial Intelligence (XAI)** dispatch decisions.

## Project Structure

- `database/` — All-in-one MySQL 8 script (`resqroute_mysql.sql` with InnoDB tables, indexes, views, Haversine function & stored procedures) plus modular `schema.sql` and `seed.sql`
- `ml_service/` — Python 3.12 + scikit-learn + SHAP Flask ML microservice (`RandomForestClassifier` for road traffic zones, `GradientBoostingRegressor` for ETA & dispatch scoring, `SHAP TreeExplainer` for XAI feature attributions)
- `backend/` — Java 17 + Spring Boot 3 REST & WebSocket (STOMP) API with XAI dispatch engine
- `frontend/` — React.js web application (Customer Mode in Blue, Driver Mode in Red, Admin Mode in Purple)
- `mobile/` — Flutter mobile application supporting Customer, Driver, and Admin modes with OpenStreetMap (`flutter_map`)

## Three Independent Modes

1. **Customer Mode (Blue Identity):** Book an ambulance, share live GPS coordinates, view real-time ambulance location & ETA on the map, inspect driver/vehicle details, and read the XAI dispatch explanation.
2. **Driver Mode (Red Identity):** Toggle availability, receive and accept/decline emergency requests, view customer location & recommended route, broadcast live GPS updates, and progress trip statuses.
3. **Admin Mode (Purple Identity):** Monitor fleet availability and ongoing emergencies on a live operations map, manage ambulances, drivers, customers, emergency requests, accident details, hospitals, and view booking statistics & XAI audit logs.

## Quick Start

### 1. Database (MySQL 8+)
```sql
SOURCE database/resqroute_mysql.sql;
```

### 2. Backend (Java 17 + Maven + Spring Boot)
Update MySQL credentials in `backend/src/main/resources/application.properties` (or via environment variables `DB_URL`, `DB_USERNAME`, `DB_PASSWORD`), then run:
```bash
cd backend
mvn spring-boot:run
```
Backend runs at `http://localhost:8080`.

### 3. Python ML + SHAP Microservice (`ml_service/`)
```bash
cd ml_service
python train_models.py
python app.py
```
ML API runs at `http://localhost:5001`.

### 4. Web Frontend (React.js + Vite)
```bash
cd frontend
npm install
npm run dev
```
Frontend runs at `http://localhost:5173`.
*(Includes an automatic **Local Simulation Mode** fallback if the Spring Boot backend is not running yet, so all three modes and XAI dispatch can be tested immediately in the browser.)*

### 4. Mobile App (Flutter)
```bash
cd mobile
flutter pub get
flutter run
```
Update `baseUrl` in `mobile/lib/services/api_service.dart` if testing on a physical device or Android emulator (`10.0.2.2:8080`).
