# WhatsApp set-up

Codes and account updates use the official WhatsApp API below (Meta, or an official gateway such as WhatsDesk via `WHATSAPP_API_BASE`). Marketing broadcasts can instead go through WAHA on a separate number - choose in admin → Marketing → Settings.

N-Health reaches people in the app (with push notifications), by email, and on WhatsApp. WhatsApp carries:
- verification codes (phone check, password reset);
- urgent alerts (emergency, hospital ready, ambulance on the way, pharmacy order ready);
- appointment reminders and job updates;
- news, only to people who opted in.

**If WhatsApp isn't set up yet, or a number isn't on WhatsApp:**
- verification codes go to the account's email;
- alerts still arrive in the app and as push notifications;
- in an emergency, the app shows the patient a **Message my emergency contact on WhatsApp** button, which sends from their own phone.

## 1. Create the WhatsApp Business account (about 30 minutes)
1. Go to **business.facebook.com** and create a Meta Business account for your company (use your CAC details).
2. In **developers.facebook.com**, create an app of type **Business**, then add the **WhatsApp** product.
3. Under **WhatsApp → API Setup → Add phone number**, add your business phone number and verify it.
   - **Virtual numbers work** if they can receive an SMS or a voice call: Meta sends a 6-digit code to it. Choose **Voice call** if the provider's SMS doesn't arrive.
   - The number must **not** be on the WhatsApp or WhatsApp Business app. If it is, delete that WhatsApp account first (in the app: Settings → Account → Delete account), then wait a few minutes.
   - Keep paying for the virtual number. If it lapses and someone else gets it, you can lose the WhatsApp account.
   - The display name must match your business (e.g. "N-Health"). Meta reviews it, usually within a day.
4. Copy the **Phone number ID**. This is `WHATSAPP_PHONE_NUMBER_ID`.
5. Create a permanent token:
   1. **Business settings → Users → System users → Add**, with role Admin.
   2. **Assign assets:** your app, with full control.
   3. **Generate token** with the permissions `whatsapp_business_messaging` and `whatsapp_business_management`.

   This token is `WHATSAPP_TOKEN`. Keep it secret.
6. **Business settings → Security centre → Start verification** (business verification). This raises your sending limits.

## 2. Get the three message templates approved
In **WhatsApp Manager → Message templates → Create template**, create these. The names must match exactly.

| Name | Category | Body | Buttons |
|---|---|---|---|
| `nhealth_code` | Authentication | (Meta's fixed text) `{{1}} is your verification code.` with "Add security recommendation" ticked and code expiry 10 minutes | **Copy code** |
| `nhealth_update` | Utility | `N-Health: {{1}}` | none |
| `nhealth_news` | Marketing | `{{1}}` | Quick reply: **Stop promotions** |

Language: English (`en`). Approval usually takes minutes to a few hours.

## 3. Add the keys to the server
In `/opt/nhealth/backend.env` (VPS), or your backend environment:
```
WHATSAPP_TOKEN=...
WHATSAPP_PHONE_NUMBER_ID=...
```
Then run `nhealth-update` (or restart the API).

**✔ Check:**
1. Open Admin → Integration status. **WhatsApp Business** should show your number and quality rating.
2. Enter your phone under **Send a test** and press **Test WhatsApp**. The message should arrive.

## 4. Receive messages (admin commands and customer chats)
1. Pick any secret phrase for the verify token, e.g. a long random word. Do not share it.
2. In `/opt/nhealth/backend.env` add:
   ```
   WHATSAPP_VERIFY_TOKEN=<your secret phrase>
   WHATSAPP_APP_SECRET=<Meta app → App settings → Basic → App secret>
   ```
   Run `nhealth-update`.
3. In **developers.facebook.com → your app → WhatsApp → Configuration → Webhook → Edit**:
   - **Callback URL:** `https://api.nhealth.com.ng/api/webhooks/whatsapp`
   - **Verify token:** the same secret phrase.
   - Press **Verify and save**, then under **Webhook fields** subscribe to **messages**.
4. Make sure your admin account has your phone number and it is **verified** (Profile → Verify phone). Only verified admin numbers can run commands.

**What admins can send to the business number:**
| Message | What happens |
|---|---|
| `help` | The list of commands |
| `stats` | Users, sign-ups today, bookings today, identity checks and support chats waiting |
| `kyc` | Identity checks waiting for review |
| `tickets` | Open support conversations, with their numbers |
| `reply <ticket> <message>` | Answers that support conversation (on WhatsApp if it came from WhatsApp) |
| `post Title \| text` | Publishes a health tip in the app |
| `notice <message>` | Super admins: an in-app notice to every user, after you reply YES |

**Customers** who message the number get a welcome with the app link, and their message appears in the admin console under support. A staff reply there goes back to them on WhatsApp. Free replies are allowed within 24 hours of their last message.

**Sign-up codes:** when someone verifies their phone in the app they can choose **WhatsApp** or SMS; the code comes with the `nhealth_code` template.

## Costs and rules
- Meta charges per message by category. Authentication and utility messages are cheap; marketing costs more. Replies to a customer within 24 hours of their last message are free.
- Send marketing only to people who ticked "marketing messages" (the broadcast tool does this automatically). People can tap **Stop promotions**.
- Keep message quality high: Meta lowers your limits if many people block the number.
