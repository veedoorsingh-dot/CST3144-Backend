# EduGo Backend API

Backend for the CST3144 After-School Activities coursework.

## Technologies
- Node.js
- Express.js
- MongoDB Atlas
- REST API
- CORS

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | / | Backend status |
| GET | /lessons | Retrieve all lessons |
| GET | /lessons/search?q=art | Search lessons |
| GET | /teachers | Retrieve teachers |
| GET | /enrolment/1001 | Retrieve enrolment |
| POST | /orders | Create an order |
| PUT | /orders/:orderId/confirm | Confirm booking |
| PUT | /lessons/:id | Update lesson details |
| GET | /images/art.jpg | Retrieve lesson image |

## Installation

1. Install Node.js.
2. Run npm install.
3. Configure the .env file.
4. Run npm start.

## Environment Variables

- MONGODB_URI
- DB_NAME=CST3144
- PORT
- ADMIN_API_KEY

Never upload .env or secret credentials to GitHub.

## Deployment

Backend:
https://cst3144-backend-m01013795.onrender.com

Frontend:
https://veedoorsingh-dot.github.io/CST3144-After-School-Activities-Vue/

## GitHub Repositories

Backend:
https://github.com/veedoorsingh-dot/CST3144-Backend

Frontend:
https://github.com/veedoorsingh-dot/CST3144-After-School-Activities-Vue
