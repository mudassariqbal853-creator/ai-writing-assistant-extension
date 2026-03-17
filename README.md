# AI Writing Assistant Extension

## Development (quick start)
1. Open Chrome and go to `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Add your OpenAI key in popup settings, or run the production build flow below.

## Production build (inject from environment variable)
```powershell
$env:OPENAI_API_KEY="sk-..."
$env:STRIPE_PAYMENT_LINK="https://buy.stripe.com/your-payment-link"   # optional
$env:PRO_ACCESS_CODE="your-secret-pro-code"                            # optional
.\build.ps1
```

Then load `dist/extension` in Chrome.

If `PRO_ACCESS_CODE` is set during build, users can unlock Pro by entering that code in the popup after payment.
