# Client communication log (Order Management)

## 11 Dec 2026 — Draft reply to Suraj Palled (not sent yet)

Context: Suraj answered Gaurav's 10 Dec courier/shipping questions (xlsx yes; India Post pincodes; rate cards differ per company; did not understand courier login; brands give their own addresses).

> Hi Suraj, thanks for the quick answers. Noted:
>
> 1. **Excel uploads:** we'll add Excel support for order imports and rate cards.
> 2. **Pincodes:** we'll use India Post's list.
> 3. **Rate cards:** agreed. Each brand will have its own rate card for every courier, and can update it on its own anytime (upload Excel or edit on screen). Old versions are kept for history. Could you share one sample rate card from any brand? We'll use it to set the upload format.
> 4. **Courier login, in simple terms:** to create real AWB numbers, print labels and get live tracking, our system has to connect to the brand's Delhivery account. For that we need two details from Delhivery: an **API token** and the **client name**. The brand's Delhivery account manager can share these (or they're in the Delhivery panel under API settings). We'd like a **test/staging login first** so we can try it without creating real shipments. The same applies to other couriers later (Bluedart, Xpressbees, etc.).
> 5. **Pickup addresses:** perfect. Each brand will enter its own warehouse addresses in the platform, and we'll register them with each courier.
>
> One question: **which brand should we start the pilot with?** If we can get that brand's Delhivery test login and one pickup address, we can show you live label generation and tracking end to end.
