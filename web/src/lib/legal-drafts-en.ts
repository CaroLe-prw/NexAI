import type { LegalKind } from "./legal"

const CONTACT = "noreply@mail.mengfanlab.top"

const TERMS = `# GoLLM Terms of Service

Welcome to GoLLM, operated by Mengfan Studio (梦凡工作室, "we" or "us"). By creating an account or using the service, you confirm that you have read and agree to these terms. If you don't agree, please don't use the service.

## 1. The service
- GoLLM is a multi-provider AI model gateway. You can call the models on the platform with one API key, or apply to become a provider and list your own channels.
- Models are supplied by providers on the platform and their upstream services. Your requests are forwarded to them for processing.
- We regularly check channel availability and model authenticity. The results are for reference only and are not a guarantee.

## 2. Accounts and keys
- You must be at least 18, or the age of majority where you live, and provide a valid email address.
- Keep your password and API keys safe. You are responsible for calls and charges made with your account or keys.
- If a key is exposed, disable or revoke it in the console immediately and contact us.

## 3. Billing
- Charges are based on actual usage, using the model's base price, time-of-day and long-context pricing, and the provider's multiplier. They are deducted from your balance.
- Providers can change their multipliers. Changes don't affect charges already incurred. You can see the cost of each call in the console.
- Streaming requests are settled when they finish, so your balance may briefly go below zero. You will need to top up before continuing.

## 4. Top-ups and refunds
- The minimum top-up is CNY 1 or the equivalent in another currency. If the top-up page shows a higher minimum, that minimum applies.
- You can request a refund of unused topped-up balance. The minimum refund is CNY 0.1 or the equivalent.
- Balance already spent, referral rewards and promotional credit can't be refunded or withdrawn.
- To request a refund, contact us from your registered email with your account and order number. Refunds normally go back to the original payment method. If that isn't possible, we will agree another method with you.
- When a top-up is refunded, any referral reward it generated is reversed.

## 5. Referral rewards
- Availability, rate, holding period, validity and caps are shown on the referral page. Changes apply only to new top-ups.
- Rewards can only be moved to your balance to call models. They can't be withdrawn as cash.
- You may not refer accounts you control or make sham top-ups to earn rewards. We may cancel rewards obtained this way.

## 6. Provider rules
- Providers must have the right to offer the channels and models they list, describe them accurately, and never pass one model off as another.
- Providers may process user content only to complete requests. They may not sell it, publish it or use it for anything else.
- We charge the published platform fee. Providers can request payouts under the rules on the payout page. We review requests before paying.
- We may delist models, or suspend or end our relationship with a provider that fails checks, is the subject of a substantiated complaint, or breaks these terms.

## 7. Prohibited use
- Illegal activity, or creating or spreading content that is illegal or violates the rights of others.
- Attacking, scanning or disrupting the platform, or bypassing billing, rate limits or security.
- Bulk scraping of platform data, or reselling the service without permission.
- Breaking the usage policies of the upstream service behind a model you call.

## 8. Suspension and termination
- We may restrict or disable an account that breaks these terms, poses a security risk, or where the law requires it. We will try to explain why in advance or promptly afterwards.
- You can stop using the service at any time and ask us to delete your account. After an account ends, unused topped-up balance is handled under section 4, except for amounts in dispute because of a violation.

## 9. Disclaimers and liability
- AI output may be inaccurate, incomplete or inappropriate. Use your own judgment, and don't treat it as medical, legal, financial or other professional advice.
- The service depends on third parties. We don't guarantee that it will be uninterrupted or error-free, or that a particular model will always be available.
- To the extent the law allows, we are not liable for indirect losses, lost profits or lost data. Our total liability to you is limited to the amount you spent on the platform in the 3 months before the event.
- Nothing in these terms excludes or limits liability that can't be excluded or limited by law.

## 10. Changes to these terms
- We may update these terms, and will announce important changes through in-app notices or similar means. Continuing to use the service after an update means you accept the new terms.

## 11. Governing law and disputes
- These terms are governed by the law of the place where we operate. This doesn't affect consumer rights you have under the mandatory law of the place where you live.
- If there is a dispute, please contact us first so we can try to resolve it. If we can't, either side may bring the matter before a court with jurisdiction.

## 12. Contact
- Operator: Mengfan Studio (梦凡工作室)
- Email: ${CONTACT}`

const PRIVACY = `# GoLLM Privacy Policy

This policy explains what information Mengfan Studio (梦凡工作室, "we" or "us") collects when you use GoLLM, how we use it, and your rights.

## 1. Information we collect
- Account: email, display name, sign-up time and last login time. We store only an irreversible hash of your password.
- Third-party login: if you use GitHub, Google or Linux.do, we store the account ID and name they provide, and your verified email if available. We never receive your password for those services.
- Payments and balance: orders, amounts, payment method, payment reference, balance changes, refunds and referral rewards. Payment takes place on a third-party payment platform. We don't store card numbers.
- Providers: business name, contact email, channel settings and the payout account details you enter.
- Call records: time, model, the provider that handled the request, token usage, cost, latency, status code, error messages, the API key used and your IP address.
- Security: we briefly record IP addresses and failed attempts to apply rate limits and prevent password guessing.

## 2. Content you send to models
- Your prompts, files and the model's responses pass through our gateway and are forwarded to the provider handling the request and its upstream services. Your client's User-Agent (client name, version and system information) is forwarded too. Your IP address is not.
- Our call records don't store the text of prompts or responses. If a request fails, we store the error message returned by the upstream, which may include fragments of your request.
- To keep a conversation with the same provider, we calculate an irreversible hash from the conversation ID or opening content and keep it for about 1 hour.
- Providers and upstream services handle this content under their own policies and may keep it. We can't control this. Please don't send passwords, identity numbers, health information or other sensitive data.

## 3. How we use information
- To provide, maintain and improve the service, including login, forwarding requests, billing and settlement.
- To handle top-ups, refunds, payouts and support requests.
- To prevent fraud, abuse and attacks, and to troubleshoot problems.
- To send verification codes, password reset emails and in-app notices.
- To meet legal obligations.
- We don't sell your personal information, and we don't use your prompts or responses to train models.

## 4. Legal bases
- Where data protection laws such as those of the EU or UK apply, we rely on: performing our contract with you, our legitimate interests in security and preventing abuse, legal obligations, and your consent.

## 5. Who we share information with
- Providers and their upstream services, to process your model requests. Providers can see usage, error messages and earnings for calls they handled, but not your email or IP address.
- Payment platforms, to process top-ups and refunds.
- Third-party login services, to verify your identity when you choose to use them.
- Infrastructure services for network acceleration and security (such as Cloudflare), hosting and email delivery.
- The person who referred you, who can see your masked email and the amounts of top-ups that generated a reward.
- Authorities, where the law requires it or it is necessary to protect the legitimate rights of users or the platform.

## 6. International transfers
- Our servers, providers and upstream services may be in different countries or regions, so your information may be processed outside the place where you live.

## 7. Browser storage
- We use your browser's local storage to keep you logged in and remember your theme, language and invite code. The site needs this to work properly.
- We don't use advertising or third-party analytics trackers. Our network security service may set necessary security cookies.

## 8. How long we keep information
- Your login expires after 7 days without use.
- Account information is kept while your account exists.
- Call and payment records are kept for reconciliation, disputes and legal obligations, and are not currently deleted automatically. You can ask us to delete them, except where the law requires us to keep them.

## 9. Security
- The site uses HTTPS. Sensitive data such as API keys and provider channel keys is encrypted, and access to the admin area is based on permissions.
- No system is completely secure. If a breach affects your data, we will notify you as the law requires.

## 10. Your rights
- Depending on the law where you live, you may ask to access, correct, export or delete your personal information, restrict or object to processing, or withdraw consent.
- Requests are currently handled by email. We will verify your identity first and reply within the time the law requires.
- If you aren't satisfied with our response, you can complain to your local data protection authority.

## 11. Children
- The service isn't intended for anyone under 18 or below the age of majority where they live. If we learn that we have collected their information, we will delete it.

## 12. Changes to this policy
- We will announce important changes through in-app notices or similar means. The page shows when it was last updated.

## 13. Contact
- Operator: Mengfan Studio (梦凡工作室)
- Email: ${CONTACT}`

export const LEGAL_DRAFTS_EN: Record<LegalKind, string> = { terms: TERMS, privacy: PRIVACY }
