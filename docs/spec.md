# Educational Solana Devnet Launchpad — Build Specification

Working name: **Launch Lab** (placeholder; Joey can rename it).  
Research date: Wednesday, December 30, 2026, morning ET.  
Deadline: **Thursday, December 31, 2026, 23:59 UTC = 6:59 PM ET**.  
Target: Meteora Shipmas day 5, devnet launch (60 points), plus a strong recording/post for the 20-point best-post bonus.  
Status: plan only. Nothing has been built, funded, deployed, or posted.

## 1. Product and constraints

Build one polished app in which a student connects their own Phantom wallet, receives free Solana devnet SOL, launches a real token on Meteora Dynamic Bonding Curve (DBC), buys some of it, sends some to a practice address, trades again, and inspects every transaction without leaving the app.

- **Devnet only.** No mainnet switch, mainnet deployment, real-money trading, or automatic posting.
- **Phantom is the primary and default wallet.** Joey rejected a burner-only experience. Practice addresses are recipients only; they never sign the student's transactions.

- Use real on-chain data for every launched token, balance, chart point, and transaction. Any preview before launch must be labeled as a preview.
- Desktop Chrome with the Phantom extension is the primary target. Make the layout responsive, but do not spend the deadline perfecting mobile.
- Target lesson length: about 5 minutes. Separate transactions are intentional because each one teaches a different concept.

### Shipmas requirements
The [Shipmas page](https://meteco.xyz/shipmas) lists 40 points for an interactive site, 60 for a devnet launch, and 80 for mainnet. Day 5 is open until December 31, 23:59 UTC. Joey needs to:
1. Set up his builder profile through the Know Your Builder form with his X handle (@joey_huudak). He can enter while it is under review.
2. Post on X, tagging @MeteoraEco and #Shipmas.
3. Submit the **post link**, not just the app link, on the Shipmas page.

The coding agent must not post or submit anything.

## 2. What Joey's Episode 4 lab already teaches

Sources reviewed: /workspace/ep04-v2/00-README.md, 01-script.md, 03-visual-beats.md, 05-codex-v2-revision-prompt.md, 06-codex-final-polish-prompt.md, and /workspace/ep04-deep-research/.

Episode 4, "Wallets & Exchanges," ends with a three-step gated lab that the Builders cohort did before a hackathon:

| Step | Tools used | Student task | How the new app replaces it |
|---|---|---|---|
| 1. Wallet | [Phantom](https://phantom.com), Chrome extension | Install Phantom, create a development wallet, open Settings → Developer Settings → Testnet Mode, select Solana Devnet, copy the public address | Connect Phantom directly and show the same instructions in an onboarding panel |
| 2. Funding | [Solana Faucet](https://faucet.solana.com) | Choose Devnet, paste address, request SOL, complete verification, return and check balance | In-app transfer from a pre-funded devnet treasury |
| 3. Transfer and verify | [Solana Explorer](https://explorer.solana.com/?cluster=devnet) | Send 0.1 devnet SOL to the club verification address, switch Explorer to Devnet, find the transaction, paste its link | Send the student's own token inside the app and open the transaction automatically |

Supporting tools:
- Public devnet RPC https://api.devnet.solana.com, using getBalance and getTransaction with encoding jsonParsed.
- Optional devnet USDC from the [Circle faucet](https://faucet.circle.com). Not needed here because the new app quotes everything in SOL.
- The recording workspace also checked alternative faucets: https://faucet.quicknode.com/solana/devnet, https://devnetfaucet.org/, and https://solstack.xyz/tools/solana-devnet-faucet.
- Other episode chapters show MetaMask, Uniswap, Jupiter, Coinbase, Ledger, and Tangem. Those are peripheral to the lab.

Known friction from that lab: the Episode 4 faucet recording stops at Cloudflare's human verification check, and Explorer required manually switching the cluster from Mainnet to Devnet. The lab also had students copying addresses and transaction links between sites.

Reuse these teaching choices:
- Explain that a public address is safe to share and a recovery phrase is never safe to share. If a student pastes something resembling a recovery phrase into an address field, reject it, clear the field, and never send or log it.
- Show real transactions and real wallets, not just homepage screenshots.
- Gate progress on verified chain state.
- The earlier Episode 4 proposal included a simulated exchange; v2 replaced it with the real devnet lab. Earlier Academy episodes used simulated or annotated explorers, such as Episode 3's /workspace/ep03-updates/ContractExplorer.tsx.
- The final Episode 4 files reviewed do **not** name Solscan. Solscan appears generally in /workspace/club-education/make_foundations.py as a block explorer. Therefore this spec supports both Solscan and Solana Explorer without claiming Solscan was part of the final Episode 4 lab.
- Episode 4 deliberately taught existing tokens only. Joey now wants students to create their own devnet tokens, so that restriction does not apply to this new app.

Optional onboarding asset: /workspace/ep04-v2/assets/lab-step1-phantom-devnet.mp4 is a 115-second recording of the Phantom setup. An illustrated three-step guide is faster for returning users; if using the clip, add it as optional help.

## 3. Recommended user flow and lesson

One workspace, with a persistent lesson rail:
**Connect → Get test SOL → Launch → Buy → Send → Sell → Finish.**

### Landing page
- Headline: "Launch your first coin. See exactly what happens."
- Subhead: "Create a coin on Solana, send it to a friend, and watch its price move on Meteora's bonding curve. Free practice network."
- Primary CTA: **Start the lesson**. It enters the workspace and opens the Phantom connection step.
- Secondary: **Explore a sample lesson**, a clearly labeled read-only preview that does not require a wallet.
- Keep the landing page short so the student reaches the actual workspace immediately.

### Step 1 — Connect Phantom
Show one compact panel:
1. Install Phantom from phantom.com if it is missing.
2. In Phantom: profile avatar → **Settings → Developer Settings → Testnet Mode**, then choose **Solana Devnet**.
3. Button: **Connect Phantom**.

The user confirms they enabled devnet with a checkbox, or clicks an explicit "I've switched to Devnet" button. Do not label this as an automatic network detection.
After connection, show a shortened, copyable address, full address on expansion, and devnet SOL balance.
Lesson: "Connecting only shares your public address. Nothing moves until you approve a transaction in Phantom."

### Step 2 — Get test SOL
- Button: **Get 0.1 test SOL**.
- The server transfers 0.1 devnet SOL from the dedicated treasury to the connected wallet.
- Animate the balance only after confirmation and record the funding transaction.
- If the wallet already has at least 0.05 devnet SOL, let the student continue without claiming, or claim if still eligible.
- Lesson: "This is real Solana devnet data. Devnet SOL is free and has no real-world value. You need SOL to create accounts and pay network fees."
- Fallback if the treasury is empty: copy-address button and links to public faucets; poll the balance when the student returns.

### Step 3 — Design and launch a coin
Left: form. Right: live preview of the coin and its launch summary.
- Name: required, 1–24 UTF-8 bytes.
- Ticker: required, 2–8 uppercase letters/numbers.
- Artwork: choose from 6–8 custom preset designs, generated as PNG assets. No upload required.
- Optional description: up to 140 characters.
- Preset choice:
  - **Simple — 1% fee** (default). Every trade pays a fixed 1% base fee.
  - **Anti-sniper — starts at 20%**. Fee falls linearly to 1% over 38 seconds.
- Read-only summary: 1,000,000,000 supply, 6 decimals, priced in devnet SOL, graduates at 0.2 SOL in the curve, estimated launch cost.
- Button: **Launch with Phantom**.

The launch creates the mint, metadata, DBC pool, and pool vaults in one transaction. In the existing devnet launch inspected during research, the entire initial supply was minted into the pool vault and the mint authority was revoked. Therefore **the student does not automatically receive spendable tokens just by launching**. Immediately explain this and move them to Buy.
Lesson: "A mint defines the token. Your launch created that definition and a Meteora pool holding the tokens. The creator still buys tokens from the pool."

### Step 4 — First buy
- Default amount **0.01 SOL**, with chips 0.005, 0.01, and 0.02.
- Show estimated tokens received, current trading fee, minimum received, price impact if available from SDK/calculated prices, and account-creation cost.
- On confirmation, update the curve marker, balances, graduation progress, and activity.
- Lesson: "You paid devnet SOL into the pool and received tokens. Buying moves the price up the curve. The price is set by the curve, not by a person accepting your order."

### Step 5 — Send tokens
- Show two practice recipients, **Alex** and **Sam**, as selectable cards with real devnet-compatible public addresses.
- Also allow **Send to a classmate** by pasting another public address.
- Default: send 25% of the student's token balance to Alex.
- Preview sender and recipient balances before and after.
- Bundle creating the recipient's associated token account (if missing) and the transfer into one transaction.
- On confirmation, animate tokens from "You" to "Alex"; both balance cards read from chain.
- Lesson: "Your wallet address and your token account are different. A token account records how many units of one token a wallet holds. The sender pays a small deposit to create the recipient's token account the first time."

### Step 6 — Sell some
- Default: sell 25% of the student's remaining tokens.
- Show the price moving down and the SOL returned.
- Display accumulated creator fees.
- Allow additional free-play buys and sells after the guided steps.
- Lesson: "Selling moves the price back down. A round trip usually returns less than you paid because each trade charges a fee."

### Step 7 — Finish
- Show a completion screen with the student's coin, a timeline of actual transactions, and three short questions:
  1. After launching, who held the initial token supply? — The Meteora pool.
  2. Why did the first transfer to Alex cost more than a later transfer? — It created Alex's token account.
  3. What happens when the curve reaches its threshold? — Curve trading stops and the pool can migrate to Meteora DAMM v2.
- Optional **Claim creator fees**, if the accrued amount and claim transaction work in testing.
- Graduation is explained with the live progress bar. Do not require graduation to finish.
- **Launch another coin** starts a second coin while preserving history, subject to the limits below.

After every successful action, show a compact confirmation receipt in the workspace and add the transaction to History. Do not force a blocking modal. The receipt has **See what happened**, which opens the transaction inspector, and **Next: ...**.

Core Phantom approvals: connect, one-time session authentication message, launch, buy, send, sell. Keep all secondary signatures optional.

## 4. Meteora DBC findings and implementation

### Official starter
[Fun Launch](https://docs.meteora.ag/invent/scaffold/fun-launch), in https://github.com/MeteoraAg/meteora-invent:
- Next.js 15, React 19, TypeScript, Tailwind, Solana Web3.js, DBC SDK, Cloudflare R2.
- Prerequisites: Node.js >= 22.12.0 and pnpm >= 10.0.0.
- Environment variables: R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID, R2_BUCKET, RPC_URL, and POOL_CONFIG_KEY.
- The current scaffold package depends on @meteora-ag/dynamic-bonding-curve-sdk ^2.0.0.

Use Fun Launch as a **reference only**. Start a small new app. The scaffold is a general trading launchpad, and adapting its analytics, charts, and storage would take longer than building this focused lesson.

### SDK version decision
- npm latest on the research date is **3.0.1**. Version 3.0.0 (December 15, 2026) moved to @solana/kit and made breaking changes to transaction builders and types.
- **Pin @meteora-ag/dynamic-bonding-curve-sdk to 2.0.1** and @solana/web3.js to 1.x. The current Meteora developer docs use this web3.js API, and it is compatible with the established Wallet Adapter stack.
- Do not install the latest DBC package blindly. Do not install bare @solana/web3.js without a version: Solana's docs say the current unpinned package installs v3.
- SDK 2.0.0 or later matches program 0.2.2, which Meteora says is live on mainnet and devnet. SDK 2.0.1 is therefore an acceptable compatibility choice for this short build.
- web3.js 1.x is in maintenance mode according to Solana. Migrate to SDK 3 after the contest if the project continues.

### Devnet support
- DBC program ID, same on mainnet and devnet: **dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN**.
- A read-only devnet check on December 30, 2026 confirmed that this program exists and is executable. The DAMM v2 program cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG also exists on devnet.
- The DBC SDK documentation does not require a Meteora API key. It needs an RPC connection and a funded devnet payer.
- Devnet genesis hash: **EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG**. Check getGenesisHash on the server before funding or submitting transactions and fail closed on mismatch.

### Configs: create once before students arrive
A DBC config is a reusable launch template. Create two shared configs with a local admin script, paid by the dedicated devnet treasury:
1. DBC_CONFIG_FIXED
2. DBC_CONFIG_ANTISNIPER

Initialize the client:
~~~ts
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { DynamicBondingCurveClient } from "@meteora-ag/dynamic-bonding-curve-sdk";

const connection = new Connection(rpcUrl, "confirmed");
const client = new DynamicBondingCurveClient(connection, "confirmed");
~~~

Use buildCurve(...) followed by client.partner.createConfig2(...). Sign the config transaction with both the payer and the newly generated config keypair. Pass transferFeeParameters: null. Anyone can create a config; a separate Meteora program deployment is not required.

Proposed configuration, successfully generated offline with SDK 2.0.1 (not submitted to devnet):
~~~ts
const params = {
  token: {
    tokenType: TokenType.SPLToken,
    tokenBaseDecimal: TokenDecimal.SIX,
    tokenQuoteDecimal: TokenDecimal.NINE,
    tokenAuthorityOption: TokenAuthorityOption.Immutable,
    totalTokenSupply: 1_000_000_000,
    leftover: 0,
  },
  fee: {
    baseFeeParams: {
      baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
      feeSchedulerParam: {
        startingFeeBps: 100, endingFeeBps: 100,
        numberOfPeriod: 0, totalDuration: 0,
      },
    },
    dynamicFeeEnabled: false,
    collectFeeMode: CollectFeeMode.QuoteToken,
    creatorTradingFeePercentage: 100,
    poolCreationFee: 0,
    enableFirstSwapWithMinFee: false,
  },
  migration: {
    migrationOption: MigrationOption.MET_DAMM_V2,
    migrationFeeOption: MigrationFeeOption.FixedBps100,
    migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
  },
  liquidityDistribution: {
    partnerLiquidityPercentage: 0,
    partnerPermanentLockedLiquidityPercentage: 0,
    creatorLiquidityPercentage: 0,
    creatorPermanentLockedLiquidityPercentage: 100,
  },
  lockedVesting: {
    totalLockedVestingAmount: 0,
    numberOfVestingPeriod: 0,
    cliffUnlockAmount: 0,
    totalVestingDuration: 0,
    cliffDurationFromMigrationTime: 0,
  },
  activationType: ActivationType.Timestamp,
  percentageSupplyOnMigration: 20,
  migrationQuoteThreshold: 0.2,
};
~~~
Both the fixed preset and the anti-sniper preset below generated successfully offline. Revalidate if any of these values change.

For the anti-sniper config, change only feeSchedulerParam to:
~~~ts
{ startingFeeBps: 2000, endingFeeBps: 100, numberOfPeriod: 19, totalDuration: 38 }
~~~
Both versions built successfully offline. The admin script must also run validateConfigParameters and record the resulting public config addresses. If the anti-sniper preset creates schedule problems, ship the fixed preset and keep an interactive explanation of anti-sniper fees.

~~~ts
const config = Keypair.generate();
const tx = await client.partner.createConfig2({
  config: config.publicKey,
  feeClaimer: admin.publicKey,
  leftoverReceiver: admin.publicKey,
  payer: admin.publicKey,
  quoteMint: NATIVE_MINT, // from @solana/spl-token
  transferFeeParameters: null,
  ...params,
});
tx.feePayer = admin.publicKey;
~~~
Make the setup script resumable: if a config environment value already exists and is valid, reuse it. Save one config's address before proceeding to the next so a partial failure does not silently create duplicates.

### Launch a pool
~~~ts
const tx = await client.creator.createPool({
  baseMint: mint.publicKey,
  config: selectedConfig,
  name,
  symbol,
  uri,
  payer: student,
  poolCreator: student,
});
tx.feePayer = student;
const pool = deriveDbcPoolAddress(NATIVE_MINT, mint.publicKey, selectedConfig);
~~~
The inspected devnet launch was signed by two accounts: the creator and the new mint.

Signing procedure:
1. Browser generates a fresh, single-use mint keypair in memory and sends only its public key to the server.
2. Server stores the metadata draft and builds the launch transaction.
3. Browser partially signs the returned legacy transaction with the mint keypair.
4. Phantom signs it. The app broadcasts the fully signed transaction to **devnet**.
5. Discard the mint keypair after confirmation. Never persist it.

If the student rejects or the transaction expires before landing, rebuild with a fresh blockhash; regenerate the mint if its in-memory key was lost. Before retrying, check whether the previous transaction landed.

The SDK also exposes client.creator.createPoolWithFirstBuy({ createPoolParam, firstBuyParam }). Do **not** combine these in the default lesson: separate launch and buy transactions make it clear that launching creates the token and buying distributes it. A combined transaction can be added later to reduce approvals.

### Swaps
- Read pool and config with client.state.getPool(pool) and client.state.getPoolConfig(...).
- Get a quote with client.pool.swapQuote2:
  - virtualPool, config
  - swapBaseForQuote: false to buy, true to sell
  - swapMode: SwapMode.ExactIn
  - amountIn: BN in base units
  - slippageBps: 100 (1%)
  - hasReferral: false
  - eligibleForFirstSwapWithMinFee: false
  - currentPoint: current slot or timestamp matching the config
  - spread getSwapQuoteTransferFees(connection, configState, { baseMint })
- Check the installed types for the exact quote output. The docs identify excludedTransferFeeAmountOut as the received amount after a Token 2022 transfer fee, and minimumAmountOut as the swap's minimum received.
- Build with client.pool.swap2({ owner, payer: owner, pool, swapBaseForQuote, swapMode: SwapMode.ExactIn, amountIn, minimumAmountOut: quote.minimumAmountOut, referralTokenAccount: null }).
- Refresh quotes every few seconds while the trade panel is open, with batching, and always rebuild immediately before signing.
- Normal guided sells and buys should stay well below graduation. If a proposed buy would exceed the remaining curve capacity, block that buy with a friendly message suggesting a smaller amount. PartialFill and ExactOut are supported by the SDK but are not needed for the MVP.
- Disable curve trading when the pool completes or migrates, and show the corresponding lifecycle state.
- Convert decimal input to integers as strings/BigInt. Never use floating-point multiplication for submitted amounts.

### Fees and creator earnings
- Base fees range from 0.25% to 99%. Optional dynamic fees respond to volatility; disable them for a simpler lesson.
- With CollectFeeMode.QuoteToken, trading fees are collected in SOL: taken from SOL input on buys and SOL output on sells.
- Meteora protocol receives 20% of each trading fee. The remaining 80% is split between creator and partner according to creatorTradingFeePercentage.
- With creatorTradingFeePercentage = 100, a 1% trade fee on 0.01 SOL is 0.0001 SOL: 0.00002 SOL protocol and 0.00008 SOL creator.
- Read client.state.getPoolFeeMetrics(pool) and client.state.getPoolFeeBreakdown(pool) to show creator earnings.
- Creator and partner fees can be claimed during the bonding-curve phase; they do not require migration.
- Optional claim: client.creator.claimCreatorTradingFeeToReceiver({ creator, payer: creator, pool, maxBaseAmount, maxQuoteAmount, receiver: creator }), using 18446744073709551615 as the maximum values.
- Small guided trades produce tiny fees. Show eight or nine decimals for these fees rather than rounding them to zero. If claiming proves awkward, display accrued fees only.

### Anti-sniper scheduler
- Supports fixed, linear, and exponential schedules. Linear subtracts the same amount each period; exponential falls by a percentage each period.
- Measured from the pool's activation point, using slots or timestamps.
- Rate limiter mode is deprecated for new configs. Do not use it.
- Show a small fee chart and live countdown for the anti-sniper preset.
- On the fixed preset, an expandable "Why do some launches start with high fees?" panel can compare the two presets without changing the launched coin.
- Warn clearly if the student tries to buy while the anti-sniper fee is still high, and let them wait until the fee drops.

### Migration
- New configs migrate to **DAMM v2**. New DAMM v1 configs are rejected.
- When quote_reserve reaches migration_quote_threshold, normal DBC swaps stop.
- Lifecycle: PreBondingCurve → PostBondingCurve only if locked vesting is needed → LockedVesting → CreatedPool.
- Meteora's automatic migration keeper is documented for mainnet and has its own eligibility thresholds (10 SOL for wrapped SOL). Do not promise automatic devnet migration.
- Manual migration: client.migration.migrateToDammV2(...), or https://migrator.meteora.ag, which supports devnet.
- Meteora also takes a fixed 0.2% protocol liquidity migration fee. At least 10% of migrated liquidity must remain locked after one day.
- MVP: show progress toward the 0.2 SOL threshold and explain graduation. Cut actual migration and post-migration trading.

### Transferring launched tokens
Yes. Use the standard SPL Token option without transfer hooks or transfer fees. DBC launches can be SPL Token or Token 2022. The inspected devnet DBC mint belonged to the standard SPL Token program and had null mint and freeze authorities. Those are standard SPL tokens, which holders can transfer with the SPL Token program. Verify this end to end in the first integration test.

~~~ts
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";

const source = getAssociatedTokenAddressSync(mint, sender);
const destination = getAssociatedTokenAddressSync(mint, recipient);
tx.add(
  createAssociatedTokenAccountIdempotentInstruction(
    sender, destination, recipient, mint, TOKEN_PROGRAM_ID
  ),
  createTransferCheckedInstruction(
    source, mint, destination, sender, amountBigInt, 6, [], TOKEN_PROGRAM_ID
  )
);
~~~
The recipient does not need SOL or a signature to receive tokens.

## 5. Costs and funding budget

Read-only measurements from devnet on December 30, 2026:

| Item | Measured amount |
|---|---:|
| One SPL DBC launch transaction | **0.015373725 SOL**, including a 0.00001 SOL network fee |
| — mint | 0.00054075 SOL |
| — DBC virtual pool | 0.0014214 SOL |
| — base and quote pool vaults | 0.000754475 SOL each |
| — Metaplex metadata account | 0.011892625 SOL |
| First observed buy | 0.1 SOL purchase + 0.000759475 SOL for the buyer's token account and network fee |
| New standard token account, current rent minimum | 0.000754475 SOL |
| Rent minimum for a 1,048-byte config | 0.0030282 SOL per config, plus transaction fee |
| Observed base network fee | 0.000005 SOL per signature |

Source launch: https://explorer.solana.com/tx/3XseQoHpJZY7TLGdHcRJJpJfkD3v47PjGqJpAVuX9Tyk5c9j43cutKsnj7ZLKBMYU1LknPJX7Qwamf59fJfbmxnM?cluster=devnet

These are samples, not guaranteed fixed prices. Metadata length, pool creation fees, priority fees, and rent settings can change the total. The proposed configs set the optional pool creation fee to zero. Show a cost estimate before launch and the actual change afterward.

**Recommended grant: 0.10 devnet SOL per wallet, once.** This covers one launch, a 0.01 SOL first buy, transfers, and several trades with room to spare. Selling returns some SOL, so the lesson does not permanently consume the whole purchase amount.
- 5 devnet SOL treasury → 50 grants.
- 10 devnet SOL treasury → 100 grants.
- Reserve an additional 0.5–1 devnet SOL for creating configs and developer testing.
- Proposed limit: two app launches per wallet for faucet-funded students. A wallet using only its own existing devnet SOL may still launch through the public program; the UI can still apply the same lesson-oriented limit.
- All caps and grant sizes in this section are product recommendations, not Solana or Meteora rules.

## 6. Phantom integration

### What the user must do
Phantom's help center says:
1. Select the profile avatar in the upper left.
2. Go to **Settings → Developer Settings**.
3. Turn on **Testnet Mode**.
4. Choose **Solana Devnet**.

Phantom displays a banner when Testnet Mode is on. This same path is documented for the browser extension and mobile. To return to mainnet, the user turns Testnet Mode off.
Recommend a separate development wallet, as Episode 4 did, but never require the student to enter a private key or recovery phrase.

### Detection and switching
- An app can detect whether Phantom is installed through Wallet Standard or window.phantom?.solana?.isPhantom.
- Phantom documents connect, disconnect, and accountChanged events for its Solana provider.
- **No documented API was found that lets a Solana web app read or change the user's Phantom Testnet Mode setting.** The documented procedure requires the user to change it in Phantom.
- Wallet Standard does allow the app to request a specific chain: feature.signTransaction({ account, chain: "solana:devnet", transaction }). Phantom publishes a devnet example using this.
- An account's advertised chains describe supported capabilities; do not present that check as proof of the network currently selected in Phantom's UI.
- Always broadcast the signed transaction ourselves through the app's devnet RPC. Avoid signAndSendTransaction, which delegates submission to Phantom.
- Test the actual extension with Testnet Mode on and off. If Phantom is on the wrong network, show the setup instructions and preserve the form. Do not invent a definitive wrong-network error unless testing identifies one.

### Integration choice
- **Recommended:** discover Phantom directly with @wallet-standard/app's getWallets() and use Wallet Standard for connection and signing, following Phantom's documented recipe. Subscribe to standard connection/change events to handle account changes.
- **Also valid:** Solana Wallet Adapter (@solana/wallet-adapter-react, wallet-adapter-react-ui, wallet-adapter-wallets) with WalletAdapterNetwork.Devnet. Phantom is Wallet Standard compatible. Customize or replace the default modal so it matches the app.
- Pick one integration and keep it consistent. Do not add support for many wallets in the MVP.
- Direct injected provider window.phantom.solana also supports connect(), signTransaction(), and signMessage(). It is a useful fallback, but Wallet Standard lets every signature request explicitly name devnet.

For Wallet Standard signing with legacy transactions:
- Serialize the partially signed legacy transaction with { requireAllSignatures: false, verifySignatures: false }.
- Pass those bytes and chain "solana:devnet" to solana:signTransaction.
- Decode the returned signedTransaction and verify that all required signatures are present.
- Listen for wallet registration so a slightly delayed extension injection does not incorrectly show "Phantom not installed."

Phantom injects its provider only on HTTPS, localhost, or 127.0.0.1. It does not inject into iframes or plain HTTP sites. Deploy the app as a top-level HTTPS site.

### Embedded wallets and mobile
Phantom previously offered Phantom Connect embedded wallets with Google or Apple sign-in. **Current Phantom docs say third-party access to Phantom Connect ends January 5, 2027.** Standard Wallet Standard and injected-provider connections continue to work. Do not build on embedded Phantom wallets.

Mobile Safari or Chrome normally needs the user to open the site inside Phantom's in-app browser; Phantom also supports deep links. A responsive read-only view is enough for mobile. Optionally add an "Open in Phantom" link using the documented browse deeplink after verifying its format.

On account change or disconnect, cancel any unsent transaction, clear wallet-specific UI, and load the new account's saved progress.

## 7. In-app devnet funding

### Current public faucet situation
- Solana's current documentation says **public devnet and testnet RPC endpoints no longer serve airdrops**. requestAirdrop and solana airdrop on the public endpoint return HTTP 410. Do not build the student faucet around public requestAirdrop.
- [faucet.solana.com](https://faucet.solana.com/) currently shows **a maximum of 2 requests every 8 hours**, with GitHub sign-in offered to unlock a higher limit. The page also says some GitHub accounts may not pass verification.
- Episode 4's recording confirms the web faucet requires human verification.
- Helius says its devnet faucet requires a **paid Helius plan**.
- Solana lists QuickNode and other alternative web faucets. Their limits were not independently verified for this plan.

### Recommended treasury
Create a dedicated, newly generated **devnet-only** treasury. Joey manually funds its public address from the official web faucet or another legitimate faucet. Keep its secret only in a server-side hosting secret. Never use Joey's personal wallet.

Funding flow:
1. Student clicks **Get 0.1 test SOL**.
2. The server issues a single-use challenge containing domain, wallet address, nonce, and expiry. Student signs this message in Phantom to prove control of the address. Store an HttpOnly session so additional writes and funding requests can reuse it.
3. The signing request should say it does not transfer funds. Explain this in the UI before opening Phantom.
4. Server validates the session and wallet, checks devnet genesis, and atomically reserves the grant in durable storage.
5. Server creates and signs a SystemProgram.transfer of 100,000,000 lamports to the authenticated wallet.
6. Persist the signature, recent blockhash, and lastValidBlockHeight **before** broadcasting.
7. Broadcast to devnet, poll confirmation, and return the signature.
8. UI shows the confirmed funding transaction.

Limits and abuse controls:
- One grant per wallet, enforced by a unique database key.
- Global daily cap, initially 50 grants per day, configurable through environment variables.
- Per-IP limit: allow a classroom on shared Wi-Fi, for example 40 grants per hour, while still enforcing the global cap. Store hashed IPs.
- Optional Cloudflare Turnstile or a classroom invite code if the public app attracts abuse. Do not require extra signup for the normal lesson.
- Keep a treasury reserve, for example 0.05 SOL, and stop issuing grants below it.
- Add a server-side FAUCET_ENABLED kill switch.
- Use origin checks and input validation, and only allow the fixed grant amount to a valid wallet address.
- If a broadcast times out, keep the grant **pending** and reconcile the original signature. Do not issue a second grant until the first is confirmed expired and absent. Use the same signed transaction for rebroadcasts.
- New wallets are cheap to create, so per-wallet caps cannot completely prevent abuse. The global cap limits the loss to test SOL.

Keep authentication to one message signature per session.

## 8. Architecture and stack

| Layer | Choice |
|---|---|
| App | Next.js 15 App Router, React 19, TypeScript; Node.js >= 22.12.0 |
| Styling | Tailwind CSS 4 with custom design tokens; no default component-library look |
| Animation | motion, plus hand-built SVG for the bonding curve |
| Icons | lucide-react |
| Client data | TanStack Query |
| Chain | @meteora-ag/dynamic-bonding-curve-sdk@2.0.1, @solana/web3.js@1, @solana/spl-token@0.4, bn.js, bs58 |
| Wallet | Phantom through @wallet-standard/app and Wallet Standard features |
| Validation | zod |
| Persistence | Upstash Redis, or another durable database with atomic operations |
| Hosting | Vercel, public HTTPS deployment with no deployment-protection wall for reviewers |

Build all chain transactions on the server in Node.js route handlers. This avoids browser polyfill problems with the SDK and keeps the RPC key private. Browser only signs serialized transactions.

### Environment variables
~~~dotenv
APP_URL=https://your-app.vercel.app
SOLANA_RPC_URL=https://api.devnet.solana.com
DEVNET_TREASURY_SECRET=...       # server only; JSON byte array or another documented encoding
DBC_CONFIG_FIXED=...
DBC_CONFIG_ANTISNIPER=...
SESSION_SECRET=...
UPSTASH_REDIS_REST_URL=...
UPSTASH_REDIS_REST_TOKEN=...
FAUCET_ENABLED=true
FAUCET_DAILY_CAP=50
~~~
- **Meteora API key:** none required by the DBC SDK.
- **RPC:** public devnet endpoint is free and was used for read-only research. Prefer a Helius or Triton devnet endpoint for a classroom: Helius format is https://devnet.helius-rpc.com/?api-key=.... Keep provider URLs server-side.
- **Cloudflare R2:** required by the stock Fun Launch configuration, but not by this design.
- Never expose treasury, RPC-key, database, or session secrets through NEXT_PUBLIC_ variables.
- Local development may use a file-backed adapter. Production must use durable storage; serverless memory and local filesystem are not sufficient.
- The setup script may use the same treasury locally. Do not commit any key files.

### Data model
- **sessions:** wallet, expiry, signed challenge nonce.
- **grants:** wallet (unique), amount, status (reserved/submitted/confirmed/failed), signature, blockhash, lastValidBlockHeight, createdAt.
- **coins:** id, mint, pool, config, creator, name, symbol, description, artwork preset, launch signature, status, createdAt.
- **practice recipients:** owner wallet, label, public address. Store only public keys for receive-only recipients, or allow the student to enter a classmate's address.
- **transactions:** id, wallet, kind, coin id, signature, status, serialized message hash, blockhash, lastValidBlockHeight, expected details, createdAt, cached parsed transaction.

Practice recipients: generate two public addresses per student and discard their private keys unless a later feature needs return transfers. Label them **"Receive-only practice wallets"** and explain that tokens sent there cannot be sent back. Do not call them simulated: the transfers and addresses are real on devnet. A student can alternatively send to another Phantom account or a classmate.

### API
| Endpoint | Purpose |
|---|---|
| POST /api/auth/challenge | Issue a single-use wallet challenge |
| POST /api/auth/verify | Verify the signed challenge and create a session |
| POST /api/faucet | Issue or return the wallet's existing grant |
| GET /api/wallet | Return SOL balance, coins, token balances, practice recipients, and history |
| POST /api/tx/prepare | Validate input and build launch, buy, sell, transfer, or optional fee claim |
| POST /api/tx/submit | Verify and broadcast the signed transaction to devnet |
| GET /api/tx/[signature] | Return normalized transaction details and confirmation state |
| GET /api/coins/[mint] | Return pool, price, progress, fees, and trade history |
| POST /api/quote | Return a fresh swap quote |
| GET /api/metadata/[id] | Public metadata JSON for the token |
| GET /api/health | Non-secret readiness: devnet status, configs present, faucet available |

Authentication: require the signed session before preparing any transaction. Ask for it at the faucet step, and also before the first launch if the student skipped funding. This adds one approval to the whole lesson, not one per action.

### Transaction preparation and submission
1. Server validates all inputs and confirms the wallet owns the relevant coin when an action requires ownership.
2. Server builds a legacy transaction, sets feePayer to the student, and fetches a fresh getLatestBlockhash("confirmed").
3. Run a simulation where practical before requesting a signature. For a launch, the new mint must be passed correctly; if simulation of an unsigned launch is unreliable, handle that through the first integration test rather than silently ignoring failures.
4. Check serialized size against the 1,232-byte legacy limit. Keep metadata URIs short.
5. Store a prepared record containing the exact message bytes or hash.
6. Return base64 transaction, prepared id, preview, and expiry.
7. Browser signs and posts the complete signed transaction.
8. Server verifies the signed message exactly matches the prepared message, verifies signatures, derives the transaction signature, and checks devnet genesis.
9. Persist the signature and submit with sendRawTransaction. Make submit idempotent.
10. Client polls confirmation. Only a confirmed transaction with meta.err === null completes a lesson step.

If Phantom modifies a transaction message during signing, detect the mismatch in the first real-wallet test. Do not turn the submission endpoint into an unrestricted relay. If necessary, define a narrow, explicit validation policy for permitted wallet changes.

### RPC limits and polling
Solana documents public RPC limits of 100 requests per 10 seconds per IP and 40 requests per 10 seconds per IP for a single method. Public endpoints can return 429.
- Use one aggregated workspace response rather than many browser requests.
- Cache confirmed transaction details permanently.
- Poll active wallet/pool state about every 5–8 seconds and pause when the tab is hidden.
- Poll pending transactions about every 1–1.5 seconds using getSignatureStatuses.
- Use exponential backoff on 429.
- Avoid broad getProgramAccounts scans. Recover a creator's pools with client.state.getPoolsByCreator only when needed.

### Metadata
Serve metadata directly from the app:
~~~json
{
  "name": "Campus Coin",
  "symbol": "CAMP",
  "description": "An educational token on Solana devnet.",
  "image": "https://your-app.vercel.app/coins/cobalt.png",
  "attributes": [{ "trait_type": "Network", "value": "Solana Devnet" }]
}
~~~
Use PNG preset artwork. Keep each launched token's metadata immutable after confirmation, matching the immutable token preset. Local development can point APP_URL at the same local server to test transactions, but external wallets cannot fetch localhost images; use the deployed HTTPS URL for the final demo.
Phantom says compatible SPL tokens are detected automatically, but safety checks can hide or warn about a token. **The app's own balance display is the source of truth**, and the lesson must not depend on the coin appearing in Phantom.

## 9. In-app transaction inspector

### Data source
- web3.js: connection.getParsedTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).
- Raw JSON-RPC: **getTransaction** with **encoding: "jsonParsed"**. There is no raw getParsedTransaction JSON-RPC method; testing that name returned "Method not found."
- Include maxSupportedTransactionVersion so versioned transactions are returned.

Recommended inspector layout: a right-side drawer, full-screen sheet on narrow screens.
1. **Header:** plain-language action, status, time, shortened signature with copy button.
2. **What happened:** one or two sentences specific to that transaction.
3. **Balance changes:** before → after and net change for the student, practice recipient, and pool, in SOL and tokens.
4. **Money diagram:** animated arrows between labeled accounts.
5. **Steps:** instructions rendered as understandable rows, with nested inner instructions indented.
6. **Costs:** distinguish network fee, funds used to buy tokens, and SOL deposited into newly created accounts.
7. **Advanced:** signers, fee payer, slot, recent blockhash, program IDs, logs, and raw JSON.
8. **External links:** Solana Explorer and Solscan.

Parsing rules:
- Use meta.err, meta.fee, transaction.message.accountKeys, transaction.message.instructions, meta.innerInstructions, meta.preBalances, meta.postBalances, meta.preTokenBalances, meta.postTokenBalances, meta.logMessages, slot, and blockTime.
- SPL Token, associated token, and System Program instructions are often returned parsed. DBC instructions may remain partially decoded; decode them from stored action type, log messages, or the SDK, and keep a fallback to the program ID.
- Aggregate token balances by owner + mint. Count a missing pre-balance or post-balance as zero only for the corresponding newly created or closed account.
- Serialize amounts as strings. Use exact integer arithmetic for display-critical values.
- Label known addresses: You, Alex, Sam, Meteora DBC, Token pool, Test SOL faucet. Preserve full copyable addresses.
- A null result immediately after submission means "still indexing"; retry briefly. A failed transaction can still have consumed a network fee; show that honestly.
- History should come from stored app transactions. Optionally reconcile with getSignaturesForAddress for the wallet or mint. Do not require an indexer.

Helius:
- Use Helius only as an optional RPC provider.
- Helius marks its old **Enhanced Transactions API as deprecated** and recommends Parsed Events.
- The Helius Parsed Events quickstart documents a mainnet endpoint and an API key, at 10 credits per request. Its devnet behavior was not verified. Standard devnet getTransaction is sufficient.

External links:
- Solana Explorer transaction: https://explorer.solana.com/tx/{signature}?cluster=devnet
- Solana Explorer address: https://explorer.solana.com/address/{address}?cluster=devnet
- Solscan transaction: https://solscan.io/tx/{signature}?cluster=devnet
- Solscan account: https://solscan.io/account/{address}?cluster=devnet
- Solscan token: https://solscan.io/token/{mint}?cluster=devnet

Always include ?cluster=devnet. Open links in a new tab. Render our own inspector rather than embedding an external explorer in an iframe.

## 10. Competitor review

The four supplied short links were resolved and the public pages were viewed without connecting a wallet or sending transactions.

| Entry | Resolved URL | Observations |
|---|---|---|
| RoboCap, via https://t.co/2hXYt7hdLA | https://launchpad.robocap.fun/ | Highly polished robotics-themed launchpad. Large illustrated/3D robot hero, restrained typography, warm off-white interface, and a launch form with a live market preview and launch sequence. It explains in plain language that one transaction creates the token and curve on devnet. Homepage showed 0 projects and 0 24-hour trades in its project section despite listing some older trades. Its launch form also asks for team, demo video, and multiple links. |
| Kitta, via https://t.co/eS91eLEADw | https://kitta.io/ | Very distinctive creator/feed product with oversized typography, a purple 3D mascot, coins, and consistent branding. Clearly labels test money and sample content. The app view is a social video feed; the captured sample video area was black. It covers many concepts at once, including tipping, brands, unlocking clips, and trading. |
| Tap Raid, via https://t.co/BlSOsWHfWp | https://tapraid.xyz/ | Game-like experience where every coin is a boss fight. Strong seasonal artwork and a live-looking price visualization. The devnet app at https://tapraid.xyz/devnet has an onboarding tour and offers quick play with a test wallet or connecting your own wallet. Busy in places, but it makes the mechanics memorable. |
| MARKNET, via https://t.co/D1oKPlsGmH | https://marknet-web.vercel.app/ | Dark devnet launchpad for forkable markets. Attractive landing hero and a clear devnet badge. The creation page is more conventional: stacked form fields, a browser file-upload control, fee-sharing settings, and technical curve terms. |

**Honest assessment:** the visual bar is high. Three of the four have distinctive art direction and custom artwork. A clean but generic dashboard will not beat them. Our advantage should be a single coherent workspace where the student performs every action and immediately understands the resulting transaction. Do not spend the available time building a large 3D landing page.

## 11. Design direction

Art direction: **a refined interactive workshop**, warm and tactile, with the precision of a financial product.
- Background: warm ivory #F5F2E9; surfaces #FFFDF7.
- Primary text and dark panels: deep blue-black #14213D.
- Primary accent: cobalt #3157E8.
- Secondary accent: vermilion #F0643C, used sparingly for attention and active states.
- Success: deep green #187A55, always paired with text or an icon.
- Typography: a distinctive display face such as Instrument Serif for short headlines, paired with Geist or Inter for UI; Geist Mono for addresses and numeric details. Self-host fonts.
- Use 8 px spacing, 16–20 px panel radii, subtle borders, and very few shadows. Avoid purple-gradient glass cards and excessive badges.
- Signature visual: a custom circular coin with layered SVG/CSS shading, slight depth, and the student's chosen artwork and ticker. It updates live as the student types.

### Workspace layout at 1440 px
- Top bar: wordmark, **Lesson**, **My coins**, **History**, persistent **Solana Devnet · Test money** badge, SOL balance, Phantom account menu.
- Left rail, about 220 px: vertical lesson steps with completed, current, and upcoming states.
- Center: the active lesson panel. After launch, this becomes the coin workspace with a large bonding-curve chart, price, graduation progress, and wallet/practice-recipient cards.
- Right, about 360 px: contextual action panel for buying, selling, or sending.
- Bottom of center: recent activity. Clicking any row opens the transaction inspector.
- Before launch, the center and right become the coin designer and live preview.
- Use one primary button per state. Preserve user input across navigation and wallet cancellation.

### Curve visualization
- Draw the actual configured curve from SDK curve data and convert prices with SDK helpers such as getPriceFromSqrtPrice.
- Mark the current on-chain price and annotate confirmed buys and sells.
- When the student previews a trade, show a ghost marker or a clearly labeled estimate where possible.
- Before launch, label the chart **Preview**.
- Use SOL prices, not fabricated USD prices. Small token prices need readable formatting; offer a toggle between price per token and market value if useful.
- If plotting the full analytical curve takes too long, use a line of confirmed on-chain price snapshots, clearly labeled, and retain an accurate graduation progress bar.

### Motion and states
- Coin creation: the coin settles into place after the launch confirms.
- Transfers: small coin moves between the two balance cards only after confirmation.
- Transactions: **Review → Approve in Phantom → Confirming on Solana → Confirmed**, with no fake progress percentages presented as chain data.
- Errors stay inline and provide a recovery action.
- Include skeletons, empty states, hover states, keyboard focus, and disabled states.
- Respect prefers-reduced-motion. Maintain readable contrast and visible focus rings.
- Responsive: below 1024 px, collapse the lesson rail into a horizontal progress indicator and stack panels.

### Copy
Use short, direct sentences. Introduce technical terms after the plain-language explanation, for example: "Token account (associated token account)". Avoid trading hype, profit promises, and meme-coin slang.

## 12. Errors, persistence, and recovery

| Situation | UI behavior |
|---|---|
| Phantom missing | Show install link and **Check again**; preserve the page |
| User rejects connection or signature | "You canceled in Phantom. Nothing was sent." Keep inputs and allow retry |
| Insufficient devnet SOL | Show required and available amounts, remaining lesson estimate, and funding fallback |
| Invalid recipient | Inline validation; reject zero address, the sender itself, and the token mint |
| Recovery phrase pasted | Clear and reject locally; warn the user; never transmit or log it |
| Quote changed / slippage | Explain that the price or fee changed and offer a refreshed quote |
| Transaction rejected before submission | Show a readable error and keep advanced logs collapsed |
| Transaction landed but failed | Show failed receipt and network fee; do not advance the lesson |
| Blockhash expired | Check original signature first; only then allow a new transaction |
| RPC rate limit or temporary outage | Show reconnecting state and retry with backoff |
| Faucet exhausted or disabled | Show official faucet fallback and auto-refresh balance on return |
| Page refresh during a transaction | Restore pending transaction from server/local storage and reconcile |
| Devnet reset or missing pool | Explain that this devnet record is no longer available and let the student start a new coin |

Store progress on the server per wallet, derived from confirmed transactions. Local storage can remember the selected coin and unfinished form, but must not be the only record.
If the student launches without completing the whole lesson, **Continue lesson** restores the correct step.

Implement a simple client state machine and disable duplicate submissions while a transaction is pending.

## 13. Build order and schedule

Suggested schedule in ET. Adjust if development starts later.

1. **Dec 30, first 2–3 hours — risk-first integration.** Create the app, pin dependencies, create both devnet configs, connect real Phantom, and complete launch → buy → transfer → sell on devnet. Do not build the full UI before this works.
2. **Dec 30, remainder — backend and funding.** Add treasury faucet, durable storage, transaction endpoints, and parsed history.
3. **Dec 31, morning — complete workspace design.** Implement landing, onboarding, coin designer, curve, trading, sending, and inspector.
4. **Dec 31, midday — polish and recovery.** Handle errors, refresh recovery, responsive layout, and motion.
5. **Dec 31, 2:00 PM — feature freeze.** Deploy publicly and run the full flow with a fresh devnet wallet in Chrome.
6. **Before 5:30 PM — record and submit.** Leave Joey time to record a 30–60 second demo, post it, and submit before 6:59 PM.

### Acceptance tests
- A fresh wallet connects through Phantom; no burner wallet is required or offered as the main path.
- Faucet grants exactly 0.1 devnet SOL once, including under simultaneous requests.
- Student launches a coin, buys, sends to Alex, and sells. All balances match devnet.
- Every confirmed action appears in History and opens an inspector with correct balance changes.
- Rejected, failed, and expired transactions never mark a lesson step complete.
- Refreshing mid-lesson restores progress; switching Phantom accounts does not mix data.
- Explorer and Solscan links always use devnet.
- Server refuses RPC endpoints whose genesis hash is not devnet.
- No secrets appear in client bundles, logs, or Git.
- Public deployment works without a hosting login.
- Check the UI at 1440×900, 1280×800, and 390×844.

## 14. Cut for time

Cut from the MVP:
- Mainnet and any network switcher.
- Custom uploads and external image storage.
- Per-student custom curves and advanced token settings.
- Token-2022, transfer fees, and transfer hooks.
- Actual migration and post-graduation DAMM trading.
- Social feeds, leaderboards, chat, and a public marketplace.
- Multiple wallet brands and embedded wallet login.
- Mobile-specific wallet deep links.
- Creator-fee claiming, if the first integration test shows any trouble; still display accrued fees.
- Classroom dashboards, user accounts, and certificates.

Keep even under time pressure: Phantom connection, in-app funding, launch, buy, send, sell, live curve, and transaction inspector.

## 15. What Joey must provide

1. **Devnet SOL for a new dedicated treasury.** Recommended: 5–10 devnet SOL total. The faucet currently requires a human verification step. The builder can generate the dedicated treasury and show Joey only its public funding address.
2. **Hosting and database access**, such as Vercel and Upstash Redis, plus approval to deploy the public app.
3. **Optional RPC account** for a more reliable devnet RPC. Public devnet RPC can be used without a key.
4. **A real Phantom test** in desktop Chrome with Testnet Mode set to Solana Devnet, including manually approving the test transactions.
5. **Shipmas submission:** verify his builder profile/KYB setup, record the demo, post on X with @MeteoraEco and #Shipmas, and submit the post.
6. Optional: final product name and whether to include Ohio State Blockchain Club branding.

No Meteora API key, Cloudflare account, or custom smart contract is required for this proposed design.

## 16. Sources

- Shipmas: https://meteco.xyz/shipmas
- Fun Launch: https://docs.meteora.ag/invent/scaffold/fun-launch
- Fun Launch repository: https://github.com/MeteoraAg/meteora-invent
- DBC overview: https://docs.meteora.ag/core-products/dbc/what-is-dbc
- DBC SDK getting started: https://docs.meteora.ag/developer-guides/dbc/typescript-sdk/getting-started
- DBC SDK examples: https://docs.meteora.ag/developer-guides/dbc/typescript-sdk/examples
- DBC SDK reference: https://docs.meteora.ag/developer-guides/dbc/typescript-sdk/reference
- DBC SDK repository: https://github.com/MeteoraAg/dynamic-bonding-curve-sdk
- DBC launch configuration: https://docs.meteora.ag/core-products/dbc/launch-configurations
- DBC accounts and permissions: https://docs.meteora.ag/core-products/dbc/accounts-and-permissions
- DBC fees: https://docs.meteora.ag/core-products/dbc/fees/overview
- DBC fee scheduler: https://docs.meteora.ag/core-products/dbc/fees/fee-scheduler
- DBC migration: https://docs.meteora.ag/core-products/dbc/migration-and-liquidity
- Phantom testnet mode: https://docs.phantom.com/developer-powertools/testnet-mode
- Phantom help: https://help.phantom.com/hc/en-us/articles/5997313271699-About-mainnet-testnet-and-devnet-networks-in-Phantom
- Phantom integration: https://docs.phantom.com/solana/integrating-phantom
- Phantom Wallet Standard: https://docs.phantom.com/developer-powertools/wallet-standard
- Phantom devnet signing example: https://docs.phantom.com/recipes/transactions/send-solana-v1-transaction
- Phantom transactions: https://docs.phantom.com/solana/sending-a-transaction
- Phantom introduction and Connect shutdown notice: https://docs.phantom.com/introduction
- Phantom token display: https://docs.phantom.com/best-practices/tokens
- Solana faucets: https://solana.com/developers/cookbook/development/airdrops-and-faucets
- Solana web faucet: https://faucet.solana.com/
- Solana clusters and RPC limits: https://solana.com/docs/references/clusters
- Solana getTransaction: https://solana.com/docs/rpc/http/gettransaction
- Solana confirmation: https://solana.com/developers/cookbook/transactions/confirmation
- Helius devnet faucet: https://www.helius.dev/docs/rpc/devnet-sol
- Helius enhanced transactions: https://www.helius.dev/docs/api-reference/enhanced-transactions/overview
- Helius parsed events: https://www.helius.dev/docs/parsed-events/quickstart
