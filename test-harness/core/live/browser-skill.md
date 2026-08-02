# Browser Automation Skill for AI Agents

> Comprehensive guide for AI agents performing browser-based tasks.
> Covers stealth, anti-blocking, element discovery, authentication, and failure recovery.

---

## 1. Agent Architecture Patterns

### The Scrape → LLM → Act Loop
Every browser agent follows this core loop:
1. **Scrape** — Extract DOM, accessibility tree, coordinates, screenshot
2. **LLM decides** — What to click, type, or extract next
3. **Execute** — Perform action via browser automation (Playwright/CDP)
4. **Verify** — Confirm state changed, handle errors
5. Repeat until goal achieved

### Multi-Engine Support
- **DOM-first** (accessibility tree) — fastest, works on most sites
- **Vision-first** (screenshot → LLM) — slower but works when DOM is weak
- **Hybrid** — default for hard sites: scrape DOM + take screenshot, let LLM cross-reference

---

## 2. Anti-Block & Stealth Techniques

### Browser Fingerprint
- **Headless detection is the #1 block signal.** Use headed mode or a forked Chromium (Browser Use Cloud).
- **Linux headful Chrome** is the most common fingerprint and easiest to detect. macOS/Windows fingerprints are harder to flag.
- **Set a real user agent** — not the default `HeadlessChrome`.
- **Patch navigator.webdriver, chrome.runtime, and other JS leaks** — use stealth plugins or connect real Chrome.

### Proxy Strategy
| Type | Stealth | Speed | Use Case |
|------|---------|-------|----------|
| Datacenter IP | Low | Fast | Simple sites (no anti-bot) |
| Residential proxy | High | Slow | Cloudflare, Datadome, PerimeterX |
| Same-country proxy | Essential | Varies | Geo-restricted content |
| Rotating proxy | Medium | Varies | High-volume scraping |

### Connect Real Chrome (Best Stealth)
```python
# 100% undetectable — uses YOUR real browser, profile, cookies, extensions
browser = Browser(cdp_url="http://127.0.0.1:9222")
```

### CAPTCHA Handling
- **Cloud-only**: Browser Use Cloud, Skyvern Cloud have built-in solvers
- **OSS workaround**: Retry with different proxy/IP, use vision + LLM for simple CAPTCHAs
- **Last resort**: Human-in-the-loop — pause and ask user

---

## 3. Element Discovery Strategies

### When DOM is Reliable (Semantically Strong)
```
<button data-action="buy-now">Buy</button>
```
- Use accessibility tree: `page.accessibility.snapshot()`
- Use CSS selectors: `page.click('[data-action="buy-now"]')`
- Use text content: `page.get_by_text("Buy")`

### When DOM is Weak (Semantically Weak — Common on React/SPA)
```
<div class="_1AtVbE _1V8LBC" onclick="handler()">Buy</div>
```
Use **mixed strategy**:
1. `browser_snapshot` — scrape a11y tree (may miss weak elements)
2. `browser_vision` — screenshot → LLM identifies button visually
3. `browser_console` — inspect raw DOM via JS to find text matches
4. `JavaScript click dispatch` — fire click event directly on matched element

```python
# When normal click fails, use JS dispatch
element = page.evaluate("""
    () => [...document.querySelectorAll('*')]
        .find(el => el.textContent.trim() === 'Buy at $411')
""")
page.evaluate("el => el.click()", element)
```

### Timing & Dynamic Content
- **Always wait** for `networkidle` before scraping
- **React/Vue SPAs** need JS execution time — don't scrape immediately
- **Modals/Dropdowns**: trigger first, then re-scrape
- **Lazy-loaded content**: scroll to trigger intersection observers
- **Poll for dynamic elements**: if element doesn't exist, wait 500ms and retry

---

## 4. Authentication & Login

### Login Flow Best Practices
1. **Navigate to dedicated login page** — embedded login modals are unstable
2. **Use OTP/TOTP services** — Linq for SMS/iMessage, pyotp for TOTP seeds
3. **State verification** — after clicking "Login", ALWAYS verify next page loaded
4. **Session persistence** — save cookies/storage state after login for reuse

### OTP Handling
- **TOTP (Google Auth, Authy)**: Generate from seed via `pyotp.TOTP(secret).now()`
- **SMS OTP**: Use Linq CLI (`linq webhooks listen --forward-to`) or termux-sms-inbox
- **Email OTP**: Poll Gmail API or IMAP inbox
- **Multi-field OTP**: Detect 4+ consecutive single-digit inputs — generate TOTP once, distribute digits

### Login Recovery
- If login flow fails, try: dedicated login page → different browser context → different IP
- OTP sessions may expire — request a new one rather than retrying stale codes
- Some sites invalidate previous OTP when a new one is requested

---

## 5. Session & State Management

### Keep Between Runs
```python
# Save cookies after login
cookies = await page.context.cookies()
storage = await page.context.storage_state()

# Restore on next run
await page.context.add_cookies(cookies)
```

### Page State Verification
A click is NOT successful just because it fired:
- Always verify next page state after every action
- Check for: URL change, new elements, error messages, loading spinners
- Re-run snapshot after each click to confirm state transition

### Crash Recovery
- Browser sessions can die mid-flow — save checkpoints
- After crash: reload product page, re-verify cart state, re-authenticate if needed
- OTP state should survive page reloads — don't assume it does

---

## 6. Price & Offer Handling

### Price Ambiguity
The lowest visible price is often misleading:
- **Card-specific offers** — what you see may depend on payment instrument
- **Conditional discounts** — UPI cashback, wallet offers, coupon codes
- **Quantity discounts** — unit price changes with quantity
- **Checkout-only coupons** — some offers only appear at payment step

### Strategy
1. Never trust the search result price — always open the live product page
2. If the API/MCP gives a price, verify it against the rendered page
3. Reconcile total before charging — use browser harness to confirm final amount
4. Report offers that couldn't be validated

---

## 7. Available Tools (Browser Use)

| Tool | Purpose |
|------|---------|
| `search` | Search queries (DuckDuckGo, Google, Bing) |
| `navigate` | Go to URL |
| `click` | Click element by index |
| `input` | Type into form fields |
| `extract` | Extract data via LLM |
| `scroll` | Scroll page |
| `send_keys` | Keyboard shortcuts (Tab, Enter, Escape) |
| `evaluate` | Execute custom JS (shadow DOM, custom selectors) |
| `wait` | Wait N seconds |
| `screenshot` | Request screenshot for visual confirmation |
| `done` | Complete the task |

### Workarounds for Unclickable Elements
```python
# Sometimes buttons can't be clicked — use keyboard navigation
# Tab → Tab → Enter to navigate and activate
# ArrowDown → Enter for dropdowns/form submission
await page.keyboard.press("Tab")
await page.keyboard.press("Tab")
await page.keyboard.press("Enter")
```

---

## 8. Prompt Engineering for Better Results

### Be Specific
```
✅ "Go to https://example.com, click 'Add to Cart', then go to checkout"
❌ "Buy something online"
```

### Name Actions Directly
```
1. Use search action to find "product"
2. Use click to open first result
3. Use extract to get the price
4. Use scroll to see more results
```

### Error Recovery Instructions
```
If navigation fails due to anti-bot:
  - Use google search to find the product instead
If page times out:
  - Go back and try alternative approach
If button cannot be clicked:
  - Use send_keys with Tab+Tab+Enter
```

---

## 9. Stealth Benchmark Rankings (2026)

| Provider | Success Rate | Notes |
|----------|:-----------:|-------|
| **Browser Use Cloud** | **81%** | Forked Chromium, in-house CAPTCHA, macOS/Win/Linux fingerprints |
| Anchor | 77% | |
| Onkernel | 67% | |
| Steel | 47% | |
| Browserbase | 42% | |
| Hyperbrowser | 40% | |
| Headless Chrome (baseline) | 2% | No stealth at all |

Source: 71 high-security sites across Cloudflare, Datadome, PerimeterX, Akamai, reCAPTCHA.

---

## 10. Quick Reference: Site Types by Difficulty

| Site Type | Difficulty | Strategy |
|-----------|:----------:|----------|
| Static HTML | Easy | DOM-only, simple selectors |
| React SPA | Medium | Wait for JS render, use a11y tree |
| Behind Cloudflare | Hard | Residential proxy + stealth browser |
| Login + OTP | Hard | Dedicated login page + Linq/TOTP |
| Anti-bot (Datadome, PerimeterX) | Very Hard | Cloud stealth browser + CAPTCHA solver |
| Canvas/WebGL rendering | Very Hard | Vision-only, no DOM access |

---

## Quick Setup

```bash
# Browser Use (OSS)
pip install browser-use
export BROWSER_USE_API_KEY=bu_xxx

# Or connect your real Chrome (best stealth)
# Open Chrome with: chrome --remote-debugging-port=9222
browser = Browser(cdp_url="http://127.0.0.1:9222")

# Linq for SMS/iMessage OTP
npm install -g @linqapp/cli
linq signup
linq webhooks listen --forward-to http://localhost:8000/webhook
```

---

*Last updated: July 2026*
