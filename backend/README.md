# AI Writing Assistant Backend (ASP.NET Core)

Clean, deploy-ready API for the Chrome extension.

## Endpoints
- `POST /rewrite`
- `POST /summarize`
- `POST /improve`

Request body:
```json
{ "text": "Your text here" }
```

Response body:
```json
{ "result": "Transformed text here" }
```

## Security
- Required header: `X-API-KEY`
- Value must match `Security:ApiKey`

## Rate Limiting
- Fixed window limiter per client IP
- Default: `30 requests / minute`

## Run locally
```powershell
cd backend/src/Api
dotnet run
```

Set environment variables:
- `OpenAI__ApiKey`
- `Security__ApiKey`
- Optional: `OpenAI__Model` (default `gpt-4o-mini`)

## Docker
```powershell
cd backend
docker build -t ai-writing-api .
docker run -p 8080:8080 `
  -e OpenAI__ApiKey="sk-..." `
  -e Security__ApiKey="your-extension-key" `
  ai-writing-api
```
