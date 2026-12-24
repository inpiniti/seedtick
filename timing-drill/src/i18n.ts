import { useSyncExternalStore } from "react";
import type { ChallengeYears, DecisionResult, Market, Tier, TimingMode } from "./types";

/**
 * 앱 전체의 언어 상태·문구·포맷터를 한곳에서 관리한다.
 * 기본 언어는 영어이며, 사용자가 한국어를 저장한 경우에만 한국어로 시작한다.
 */

export type Locale = "en" | "ko";

export const LOCALE_STORAGE_KEY = "timing-drill:v1:locale";
export const LOCALE_CHANGE_EVENT = "timing-drill:locale-change";

const en = {
  "app.brand": "Timing Drill",
  "app.title": "Timing Drill — Blind chart timing trainer",
  "app.skip": "Skip to main content",
  "app.footer":
    "Virtual ₩10,000,000 seed · 0.5% slippage · all results stored anonymously · survives refresh",
  "app.recovery.roundLostTitle": "Your round connection was lost",
  "app.recovery.roundLostBody":
    "Your capital and cumulative days are safe. We'll start a new round from here.",
  "app.recovery.roundLostCta": "Start a new round",
  "app.recovery.sessionTitle": "Your game session expired",
  "app.recovery.sessionBody":
    "Start a new challenge to continue. The leaderboard is still here.",
  "app.recovery.sessionCta": "Start a new challenge",
  "app.recovery.home": "Go to start",
  "app.errorRetry": "Try again",
  "app.loadingAria": "Preparing a round",
  "app.loadingNote": "Picking a random stock and time period…",
  "app.finishStepsAria": "Challenge complete screens",
  "app.finishStepChart": "Final chart",
  "app.finishStepResult": "Challenge results",
  "app.finishStepNicknameNeeded": "Nickname needed",

  "topbar.accountAria": "Cumulative account",
  "topbar.seed": "Seed",
  "topbar.streakAria": "{count} wins in a row",
  "topbar.streak": "{count} in a row",
  "topbar.navAria": "Main menu",
  "topbar.leaderboard": "Leaderboard",
  "topbar.replay": "My rounds",
  "topbar.feedback": "Feedback",
  "topbar.home": "Home",
  "topbar.progressAria": "{years}-year challenge progress",

  "lobby.eyebrow": "Blind training across 24 global markets",
  "lobby.headline1": "Unknown stock and date.",
  "lobby.headline2": "Trade the chart alone.",
  "lobby.desc": "Train on random daily bars, tiered vs the {symbol}.",
  "lobby.shortcutsAria": "Keyboard shortcuts",
  "lobby.buySell": "Buy / Sell",
  "lobby.pass": "Pass",
  "lobby.pause": "Pause",
  "lobby.nextBar": "Next bar",
  "lobby.periodTitle": "Challenge length",
  "lobby.periodNote": "Target {days} days · S&P {pct}",
  "lobby.periodAria": "Challenge length",
  "lobby.years1": "1-year",
  "lobby.years1Caption": "250 trading days · Sprint",
  "lobby.years3": "3-year",
  "lobby.years3Caption": "750 trading days · Balanced",
  "lobby.years5": "5-year",
  "lobby.years5Caption": "1,250 trading days · Challenge",
  "lobby.years10": "10-year",
  "lobby.years10Caption": "2,500 trading days · Marathon",
  "lobby.speedTitle": "Bar speed",
  "lobby.speedAria": "Bar speed",
  "lobby.mode1": "1s",
  "lobby.mode1Caption": "A new daily bar opens every second",
  "lobby.mode3": "3s",
  "lobby.mode3Caption": "A new daily bar opens every 3 seconds",
  "lobby.mode5": "5s",
  "lobby.mode5Caption": "A new daily bar opens every 5 seconds",
  "lobby.modeManual": "Manual",
  "lobby.modeManualCaption": "Advance one bar with each click",
  "lobby.resume": "Resume {days}/{target}d",
  "lobby.startNew": "New challenge (reset)",
  "lobby.start": "{years} · {mode} — Start drill",
  "lobby.startGameOver": "{years} · {mode} — Start a new challenge",
  "lobby.martingale":
    "Martingale betting — start at ₩10,000 each round, double after a loss, reset after a win (all-in if capital is short)",

  "arena.stockAria": "Stock info",
  "arena.now": "Now",
  "arena.undisclosedName": "The stock and date are revealed after you decide",
  "arena.undisclosedMarket": "Hidden",
  "arena.elapsedBars": "Elapsed bars",
  "arena.decisionPoint": "Decision date",
  "arena.bet": "Bet",
  "arena.exitSell": "Sell price",
  "arena.exitPass": "Pass price",
  "arena.tradingPanelAria": "Trading panel",

  "chart.pause": "Pause",
  "chart.resume": "Resume",
  "chart.viewAria": "Chart view",
  "chart.full": "Full history",
  "chart.trade": "Zoom to trade",
  "chart.maLegend": "Moving averages",
  "chart.maLabel": "MA",
  "chart.pauseNotice": "Paused. Resume to buy or sell.",
  "chart.pauseBadge": "Paused",
  "chart.pauseFrozen": "Time is frozen",
  "chart.close": "Close",
  "chart.vsBase": "vs {base}",
  "chart.buyPrice": "Buy price",

  "decision.aria": "Trading decision",
  "decision.pausedHint": "Paused. Resume before trading.",
  "decision.manualHint": "Manual · full-size fills · {slippage}% slippage",
  "decision.manualHintBet": "Manual · bet {amount} · {slippage}% slippage",
  "decision.sellHint": "Sell all at market · {slippage}% slippage",
  "decision.sellHintBet": "Sell {amount} at market · {slippage}% slippage",
  "decision.buyHint": "Full-size fills · {slippage}% slippage",
  "decision.buyHintBet": "Bet {amount} · {slippage}% slippage",
  "decision.advance": "Next bar",
  "decision.advanceNote": "Each click opens the next bar",
  "decision.buy": "Buy",
  "decision.sell": "Sell",
  "decision.pass": "Pass",
  "decision.aiPlay": "Let AI play",
  "decision.aiStop": "I'll take over",
  "decision.aiHint": "AI is playing · 20-day win prob {prob} · expected {exp}",
  "decision.aiHintRatio5": "AI is playing · 5-day expected return {exp}",
  "decision.aiWaiting": "AI is watching for an entry…",
  "decision.aiLlmBuyOk": "LLM gate approved entry",
  "decision.aiLlmBuyBlocked": "LLM gate blocked entry",
  "decision.aiLlmSellOk": "LLM gate approved sell",
  "decision.aiLlmHold": "LLM gate blocked panic sell",
  "decision.aiLlmAbstain": "LLM abstained (quant only)",
  "livepaper.title": "Live paper trading",
  "livepaper.subtitle": "Real US data · virtual ₩10M · server-run",
  "livepaper.empty": "No trades yet. The first AI decision shows up here.",
  "livepaper.error": "Connection hiccup — try refreshing in a bit.",
  "livepaper.refresh": "Refresh",
  "livepaper.holding": "Holding",
  "livepaper.cash": "Standing by",
  "livepaper.modelOff": "The AI model isn't on the server yet. Run it locally.",
  "livepaper.running": "Deciding now",
  "livepaper.lastRun": "Last decision",

  "hud.noPositionAria": "No open position",
  "hud.position": "Position",
  "hud.waiting": "Standing by",
  "hud.emptyNote": "Buy to see live P&L",
  "hud.holding": "Holding",
  "hud.barCount": "Bar {count}",
  "hud.autoExit": "Auto-exit in {count} bars",
  "hud.remaining": "{count} bars left",

  "reveal.aria": "Answer",
  "reveal.turnReturn": "This round's return",
  "reveal.betOf": "Bet {amount}",
  "reveal.nextBet": "Next bet",
  "reveal.betReset": "Win — reset to base bet",
  "reveal.betDoubled": "Loss — doubled for the next round",
  "reveal.betKept": "Pass — bet unchanged",
  "reveal.lossStreak": "Loss streak {count}",
  "reveal.noEffect": "Not counted",
  "reveal.notRecorded": "Not added to your record",
  "reveal.notEntered": "You didn't enter",
  "reveal.periodUsed": "Time used",
  "reveal.tradingDays": "{count} trading days",
  "reveal.heldOf": "Held for {count}",
  "reveal.noBuy": "Passed without buying",
  "reveal.verdict": "Verdict",
  "reveal.autoClosed": "Auto-closed",
  "reveal.instant": "Instant close",
  "reveal.manual": "Your decision",
  "reveal.fillPrice": "Fill price",
  "reveal.slippageNote": "After slippage",
  "reveal.futureHigh": "Future high",
  "reveal.futureLow": "Future low",
  "reveal.nextRound": "Next round",
  "reveal.finishResult": "View results",
  "reveal.restart": "Start a new challenge",

  "tracker.aria": "Progress",
  "tracker.title": "This challenge",
  "tracker.streak": "{count} wins in a row",
  "tracker.days": "{done} / {total}",
  "tracker.chartAria": "Cumulative return trend: {pct}",
  "tracker.assetTrend": "Equity trend",
  "tracker.winRate": "Win rate",
  "tracker.trades": "Trades",
  "tracker.tradeCount": "{count}",
  "tracker.rounds": "Rounds",
  "tracker.recent": "Recent rounds",
  "tracker.empty": "No completed rounds yet",
  "tracker.hotkeysAria": "Keyboard shortcuts",
  "tracker.buySell": "Buy / Sell",
  "tracker.pass": "Pass",
  "tracker.pause": "Pause",
  "tracker.nextBar": "Next bar",
  "tracker.nextRound": "Next round",

  "action.SELL": "Sold",
  "action.PASS": "Passed",
  "action.AUTO_SELL": "Auto-sold",
  "action.AUTO_PASS": "Auto-passed",
  "action.BUY": "Buy",

  "finish.aria": "Challenge results",
  "finish.chartPaneAria": "Final chart",
  "finish.chartTabsAria": "Chart view",
  "finish.equityTab": "Equity curve",
  "finish.roundTab": "Last round",
  "finish.equityAria": "Cumulative equity return curve",
  "finish.roundAria": "Last round closing price",
  "finish.equityCaption": "Cumulative equity return",
  "finish.roundCaption": "Last round close",
  "finish.bars": "{count} bars",
  "finish.nickname": "Nickname",
  "finish.nicknamePlaceholder": "Leave blank to record as Anonymous",
  "finish.saving": "Saving…",
  "finish.saveName": "Save name",
  "finish.registerNickname": "Register nickname",
  "finish.changeNickname": "Change nickname",
  "finish.retryRecord": "Save again",
  "finish.recording": "Saving your record…",
  "finish.leaderboard": "View leaderboard",
  "finish.myStats": "My stats",
  "finish.share": "Share result",
  "finish.done": "Done",

  "tier.eyebrow": "Cumulative tier",
  "tier.promoted": "Promoted",
  "tier.demoted": "Demoted",
  "tier.atRisk": "Demotion risk",
  "tier.updateAria": "Cumulative tier change",
  "tier.pendingAria": "Pending cumulative tier",
  "tier.pending": "Pending",
  "tier.pendingCta": "Register a nickname to build your tier",
  "tier.myAria": "My cumulative tier",
  "tier.unregisteredAria": "Cumulative tier guide",
  "tier.unregistered": "Not registered",
  "tier.emptyBody":
    "No nickname is linked to this device yet. Finish a challenge and register a nickname to keep building your tier and record.",
  "tier.cardAria": "{name}'s cumulative tier",
  "tier.heading": "My cumulative tier",
  "tier.headingStats": "Cumulative tier",
  "tier.rankOf": "#{rank} of {total} players",
  "tier.firstRank": "First rank",
  "tier.played": "Runs",
  "tier.wins": "Wins",
  "tier.streak": "Streak",
  "tier.peak": "Peak",
  "tier.playedValue": "{count} runs",
  "tier.winsValue": "{count} wins",
  "tier.streakValue": "{count} in a row",
  "tier.maxTier": "Top tier",
  "tier.lpToNext": "{lp} LP to next tier",
  "tier.progressAria": "{tier} progress",
  "tier.recordMeta": "{games} runs · {wins} wins",
  "tier.streakMeta": "{count} in a row",

  "nickname.defaultUnavailable":
    "The default nickname doesn't earn tier points. Please enter another name.",
  "nickname.taken": "That nickname is already taken. Please choose another one.",
  "nickname.checkError": "Couldn't check that nickname. Please try again.",
  "nickname.tooShort": "Please enter at least 2 characters.",
  "nickname.defaultNotAllowed": "The default nickname can't be used. Please enter another name.",
  "nickname.saveError": "Couldn't save your nickname. Please try again in a moment.",
  "nickname.recoverNameShort": "Please enter the nickname to recover (at least 2 characters).",
  "nickname.recoverCodeRequired": "Please enter your recovery code. Example: TD-123456-K",
  "nickname.recoverMismatch": "That nickname and recovery code don't match.",
  "nickname.recoverError": "Couldn't recover your tier. Please try again in a moment.",
  "nickname.copyError": "Couldn't copy. Please write the code down manually.",
  "nickname.deviceLinked":
    "This device is already linked to another nickname. Please clear that nickname first.",
  "nickname.registeredTitle": "Nickname registered",
  "nickname.recoveredTitle": "Tier linked",
  "nickname.successBody": "{name}'s tier and record are now linked to this device.",
  "nickname.tierSummary": "{grade} · {rating} LP total",
  "nickname.promotedSuffix": " · Promoted!",
  "nickname.profileRank": "#{rank} of {total} players",
  "nickname.firstRank": "First rank",
  "nickname.recoveryCodeLabel": "Recovery code · needed on a new device",
  "nickname.copied": "Copied",
  "nickname.copy": "Copy",
  "nickname.confirm": "OK",
  "nickname.registerTitle": "Register a nickname?",
  "nickname.changeTitle": "Change nickname",
  "nickname.recoverTitle": "Recover an existing nickname",
  "nickname.registerDesc":
    "Once you pick a nickname, your tier and record will follow it starting with this run.",
  "nickname.changeDesc":
    "Changing your nickname moves this device's tier and record with it.",
  "nickname.recoverDesc":
    "On a new device, use your recovery code to continue your cumulative tier.",
  "nickname.closeAria": "Close nickname registration",
  "nickname.tabsAria": "Nickname setup method",
  "nickname.newTab": "New nickname",
  "nickname.recoverTab": "Recovery code",
  "nickname.nameLabel": "Nickname",
  "nickname.namePlaceholder": "2–12 characters, e.g. ChartMaster",
  "nickname.checking": "Checking availability…",
  "nickname.later": "Later",
  "nickname.registering": "Registering…",
  "nickname.register": "Register nickname",
  "nickname.laterNote":
    "If you tap Later, this run stays Anonymous and won't count toward your tier.",
  "nickname.changeNote":
    "Your new nickname will apply to this completed run and your cumulative tier.",
  "nickname.recoverNamePlaceholder": "Nickname to recover",
  "nickname.recoveryCodeField": "Recovery code",
  "nickname.codeHint": "This code is shown only once, when you first register a nickname.",
  "nickname.cancel": "Cancel",
  "nickname.recovering": "Checking…",
  "nickname.recoverCta": "Link tier",
  "nickname.recoverNote":
    "If you lost your recovery code, you'll need to start over with a new nickname on this device.",
  "nickname.previewConflict":
    "That nickname is already taken. Pick another name to apply your tier.",
  "nickname.previewWin":
    "Tiers don't accrue as Anonymous. Register a nickname and this run (+{lp} LP) will start your tier.",
  "nickname.previewGeneric":
    "Tiers don't accrue as Anonymous. Register a nickname and your tier and record will follow you from now on.",

  "shutter.prevDay": "Prev close",

  "cutin.profit": "Profit taken {pct}",
  "cutin.autoProfit": "Auto take-profit",
  "cutin.bigProfit": "Big win",
  "cutin.dropDefense": "Dodged the drop",
  "cutin.worstAvoided": "Avoided a {pct} worst case",
  "cutin.challengeComplete": "Challenge complete",
  "cutin.challengeCompleteSub": "Check out your final results",

  "result.heading": "{years} challenge complete",
  "result.win": "Win",
  "result.loss": "Loss",
  "result.compare": "My cumulative return {mine} vs S&P 500 {bench} over {years}",
  "result.note": "Benchmark: {name} · {days} total · Excess return {alpha}",
  "result.raceAria": "My return vs S&P 500",
  "result.me": "Me",
  "result.statsTrades": "Total trades",
  "result.tradesValue": "{count}",
  "result.statsWinRate": "Buy win rate",
  "result.statsRounds": "Rounds played",
  "result.disposition": "Trading style",
  "result.avgWinHold": "Avg. winning hold",
  "result.avgLossHold": "Avg. losing hold",
  "result.days": "{count} days",
  "result.rank": "My rank",
  "result.rankValue": "#{rank}",
  "result.ofPlayers": "/ {count} players",
  "result.topPrefix": "(top ",
  "result.topPercent": "(top {pct}%)",
  "result.alphaFlash": "ALPHA BREAKTHROUGH",

  "feedback.aria": "Send feedback to the developer",
  "feedback.title": "Send feedback",
  "feedback.desc": "Tell us what felt off or what you'd like to see.",
  "feedback.close": "Close",
  "feedback.typesAria": "Feedback type",
  "feedback.bug": "Bug report",
  "feedback.idea": "Feature request",
  "feedback.other": "Other",
  "feedback.doneTitle": "Thanks — your feedback is on its way",
  "feedback.doneBody": "We'll review it as soon as we can. Thanks for helping!",
  "feedback.doneClose": "Close",
  "feedback.message": "Message",
  "feedback.placeholder": "Tell us where and what went wrong so we can fix it faster.",
  "feedback.minLength": "Please enter at least {count} characters",
  "feedback.email": "Email for a reply (optional)",
  "feedback.emailPlaceholder": "Leave your email if you'd like a reply",
  "feedback.honeypot": "Website",
  "feedback.send": "Send",
  "feedback.sending": "Sending…",
  "feedback.retry": "Send again",
  "feedback.note": "Only your nickname, current screen, and screen size are sent.",
  "feedback.errorGeneric": "We're having trouble connecting. Please try again in a moment.",

  "shutter.marketSearch": "Scanning markets",
  "shutter.status0": "Scanning 24 global markets",
  "shutter.status1": "Pulling a random historical window",
  "shutter.status2": "Connecting to the server · almost there",
  "shutter.marketScan": "Scanning {market}",
  "shutter.ready": "Chart ready",
  "shutter.synced": "Blind chart synced",
  "shutter.undisclosedStock": "Hidden stock",
  "shutter.undisclosedTime": "Hidden date",
  "shutter.labelMarket": "Market",
  "shutter.labelTime": "Date",
  "shutter.labelRule": "Rules",
  "shutter.rule": "{bars} bars · {mode}",
  "shutter.era": "{year} window",
  "shutter.event1999": "1999 · Dot-com bubble",
  "shutter.event2008": "2008 · Global financial crisis",
  "shutter.event2016": "2016 · Brexit",
  "shutter.event2020": "2020 · Pandemic crash",
  "shutter.event2022": "2022 · Rate hikes",
  "shutter.event2024": "2024 · Tech rally",

  "preview.undisclosed": "Hidden",
  "preview.meta": "{years} target · S&P 500 {pct} · {mode}",
  "preview.buy": "Buy",
  "preview.upBuy": "Up · Buy",
  "preview.downSell": "Down · Sell",
  "preview.reveal": "Stock and date revealed right after you decide",

  "week52.title": "52-week price range",
  "week52.low": "Low",
  "week52.current": "Now",
  "week52.high": "High",
  "week52.ariaText": "52-week low {low}, high {high}, now at {pct}%",

  "lb.aria": "Timing Drill leaderboard",
  "lb.backAria": "Back to previous screen",
  "lb.title": "Leaderboard",
  "lb.searchPlaceholder": "View stats by nickname",
  "lb.searchAria": "Search nickname",
  "lb.viewStats": "View stats",
  "lb.mine": "My stats",
  "lb.mineTitle": "View stats for my nickname",
  "lb.yearsAria": "Challenge length",
  "lb.periodAria": "Time range",
  "lb.filterLabel": "Period",
  "lb.periodToday": "Today",
  "lb.periodWeek": "This week",
  "lb.periodMonth": "This month",
  "lb.periodAll": "All time",
  "lb.count": "Total {count} runs",
  "lb.countPrefix": "Total ",
  "lb.countSuffix": " runs",
  "lb.avg": "Avg {pct}",
  "lb.avgPrefix": "Avg ",
  "lb.winRate": "Win rate {pct}",
  "lb.winRateLabel": "Win rate",
  "lb.loadingAria": "Loading",
  "lb.empty": "No records in this period yet.",
  "lb.emptyHint": "Be the first to set one!",
  "lb.rowMeta": "{mode} · {trades} trades · {time}",
  "lb.nicknameTitle": "View {name}'s stats",
  "lb.meFooter": "My rank {rank} of {total} players",
  "lb.top": "Top {pct}%",
  "lb.win": "Win",
  "lb.loss": "Loss",
  "lb.justNow": "Just now",
  "lb.minutesAgo": "{count}m ago",
  "lb.hoursAgo": "{count}h ago",
  "lb.daysAgo": "{count}d ago",
  "lb.boardAria": "Leaderboard type",
  "lb.boardRecords": "Completed runs",
  "lb.boardTier": "Cumulative tier",
  "lb.tierCountPrefix": "Tier players ",
  "lb.tierCountSuffix": "",
  "lb.tierNote": "Only devices with a registered nickname are counted",
  "lb.tierRankNote": "Highest LP ranks first",
  "lb.tierEmpty": "No tiered players yet.",
  "lb.tierEmptyHint": "Finish a challenge and register a nickname to appear here.",
  "lb.tierRowMeta": "{games} runs · {wins} wins · Peak {peak}",
  "lb.tierWinStreak": "{count} in a row",
  "lb.tierMeFooter": "My tier {rank} of {total} players",
  "lb.tierError": "Couldn't load cumulative tiers.",
  "lb.lp": "{value} LP",

  "ps.aria": "{name}'s stats",
  "ps.title": "{name}'s stats",
  "ps.mine": "My stats",
  "ps.subtitle":
    "Public profile, no login needed · records under the same nickname are combined.",
  "ps.searchPlaceholder": "View another nickname's stats",
  "ps.searchAria": "Search nickname",
  "ps.viewStats": "View stats",
  "ps.yearsAria": "Challenge length filter",
  "ps.yearsLabel": "Period",
  "ps.yearsAll": "All time",
  "ps.yearsSheetTitle": "Challenge length",
  "ps.yearsClose": "Close period picker",
  "ps.loadingAria": "Loading",
  "ps.emptyTitle": "No completed runs yet.",
  "ps.emptyBody":
    "Finish a challenge and this nickname's stats will start filling in automatically.",
  "ps.kpiRuns": "Runs",
  "ps.kpiRunsValue": "{count} runs",
  "ps.kpiWinRate": "S&P 500 win rate",
  "ps.kpiBestTier": "Best tier",
  "ps.kpiAvgExcess": "Avg. excess return",
  "ps.kpiPercentile": "Overall position",
  "ps.kpiTop": "Top {pct}%",
  "ps.kpiMdd": "Max drawdown",
  "ps.traitsTitle": "Trading style",
  "ps.traitsBadge": "Level A · applies to recent records",
  "ps.payoff": "Avg. payoff ratio",
  "ps.archetype": "Trading style",
  "ps.collecting": "Collecting records",
  "ps.dodge": "Pass dodge rate",
  "ps.traitHint": "{trades} total trades · {runs} runs with detailed metrics.",
  "ps.growthTitle": "Growth trend",
  "ps.growthBadge": "Annualized excess return · gray dotted line is the last-5 average",
  "ps.modeTitle": "Speed affinity",
  "ps.modeBadge": "Instinct vs. deliberation",
  "ps.yearTitle": "Challenge length fit",
  "ps.yearBadge": "Avg. return · tier distribution",
  "ps.scatterTitle": "Trade frequency vs. return",
  "ps.scatterBadge": "One dot = one completed run · excess return",
  "ps.levelbTitle": "Round DNA",
  "ps.levelbBadge": "Level B · {rounds} rounds analyzed",
  "ps.mfe": "Peak unrealized gain (MFE)",
  "ps.mae": "Peak unrealized loss (MAE)",
  "ps.capture": "Gain capture rate",
  "ps.levelbMetricAria": "Round DNA sort metric",
  "ps.levelbMetricReturn": "By return",
  "ps.levelbMetricWinRate": "By win rate",
  "ps.levelbMarketsTitle": "By country",
  "ps.levelbMarketsCount": "{count} countries",
  "ps.levelbContextsTitle": "By market context",
  "ps.levelbContextHint": "60-day trend at entry",
  "ps.levelbCaptionWinRate": "{rounds} rounds · avg. return {ret}",
  "ps.recentTitle": "Recent runs",
  "ps.recentBadge": "Up to 8",
  "ps.recentMeta": "{years} · {trades} trades · {date}",
  "ps.captionRuns": "{runs} runs · {pct}% win rate",
  "ps.captionRounds": "{rounds} rounds · {pct}% win rate",
  "ps.growthNeedMore": "Finish 3 or more runs to make this trend more accurate.",
  "ps.growthUp": "Your recent annualized excess return is {diff}%p better than at the start.",
  "ps.growthDown": "Recent excess return is {diff}%p lower. A short break is fine too.",
  "ps.growthFlat": "Your excess return has been holding steady.",
  "ps.freqNeedMore": "Need more records to see how trade frequency relates to results.",
  "ps.freqNoSpread":
    "Once you have runs at varied participation levels, we can spot over-trading.",
  "ps.freqLowBetter": "Runs with fewer trades had a higher win rate ({low}% vs {high}%).",
  "ps.freqHighBetter":
    "Runs with more active trading had a higher win rate ({high}% vs {low}%).",
  "ps.freqSame": "No clear difference between trade frequency and win rate yet.",

  "charts.trendEmpty": "Finish a few runs and the trend will appear here.",
  "charts.trendAria": "Annualized excess return trend over the last {count} runs",
  "charts.trendPoint": "{date} · {years} · {ret}",
  "charts.barsEmpty": "No records to compare.",
  "charts.scatterEmpty": "Finish a few runs and the distribution will appear here.",
  "charts.scatterAria": "Distribution of trade participation and annualized excess return",
  "charts.scatterPoint": "Participation {pct}% · excess return {ret} · {years}",
  "charts.scatterX": "Trade participation rate",
  "charts.scatterY": "Annualized excess return",
  "charts.scatterWin": "Win",
  "charts.scatterLoss": "Loss",

  "replay.aria": "My play records",
  "replay.title": "My play records",
  "replay.desc":
    "Replay the stock and your entry and exit points like the results screen. Records never leave this browser.",
  "replay.back": "Back to game",
  "replay.emptyTitle": "No saved rounds yet",
  "replay.emptyBody":
    "Finish a round and it will appear here. Records stay on this device and are never uploaded.",
  "replay.start": "Start a game",
  "replay.listAria": "Saved rounds",
  "replay.prevRecord": "Previous record",
  "replay.nextRecord": "Next record",
  "replay.decidedAt": "Chosen on {date}",
  "replay.buyDate": "Buy date",
  "replay.noBuy": "No buy",
  "replay.sellDate": "Sell date",
  "replay.passDate": "Passed on",
  "replay.holding": "Holding period",
  "replay.tradingDays": "{count} trading days",
  "replay.turnReturn": "This round's return",

  "shared.errorDocTitle": "Result not found · Timing Drill",
  "shared.errorTitle": "We couldn't find this shared result",
  "shared.errorBody":
    "The link may be broken or only partially copied. Start a new challenge on Timing Drill.",
  "shared.errorCta": "Start Timing Drill",
  "shared.headerCta": "Try it yourself",
  "shared.finalAccountAria": "Shared final account",
  "shared.finalCapital": "{name}'s final capital",
  "shared.cumulativeReturn": "Total {pct}",
  "shared.cumulativeDays": "Total {days}",
  "shared.progressAria": "{years} challenge complete",
  "shared.resultAria": "{name}'s challenge result",
  "shared.heading": "{name}'s {years} result · {mode}",
  "shared.cta": "Take the challenge",
  "shared.title": "{name}'s {years} challenge result · Timing Drill",

  "share.aria": "Share result",
  "share.title": "Share result",
  "share.note": "Share the link to show your completed run and trading-style report.",
  "share.previewAria": "Share card preview",
  "share.previewTop": "Timing Drill · {years}",
  "share.previewHint": "Paste it into a chat to open your record with a style preview.",
  "share.summaryPlayer": "{name} · {years} challenge ({mode})",
  "share.summaryAlpha": "vs S&P 500 {pct}",
  "share.summaryTrades": "{trades} trades · {pct}% win rate",
  "share.summaryMdd": "MDD -{pct}%",
  "share.linkLabel": "Result link to share",
  "share.linkAria": "Shared result page URL",
  "share.linkCopied": "Copied",
  "share.copyLink": "Copy link",
  "share.linkNote": "Send it in a chat and your record opens with a result preview.",
  "share.imageSaved": "Saved",
  "share.saveImage": "Save image",
  "share.shareLink": "Share link",
  "share.copied": "Copied",
  "share.copyText": "Copy summary text",
  "share.copyLinkError": "Couldn't copy the link. Long-press the address to copy it.",
  "share.copyTextError": "Couldn't copy to the clipboard.",
  "share.summaryTitle": "[Timing Drill] {name}'s {years} challenge ({mode})",
  "share.summaryLine": "{tier} · {result} {ret} (vs S&P 500 {alpha}){rank}",
  "share.summaryRank": " · #{rank}/{total} players (top {pct}%)",
  "share.summaryTop": " · top {pct}%",
  "share.summaryStyle":
    "Trading style {tag} · {trades} trades ({pct}% win rate) · MDD -{mdd}%",
  "share.imageBrand": "Timing Drill",
  "share.imageSub": "{years} challenge · {mode}",
  "share.imageResult": "{result} {ret}",
  "share.imageMeta": "{tier} · vs S&P 500 {alpha}",
  "share.imageFoot":
    "Trading style {tag} · {trades} trades ({pct}% win rate) · MDD -{mdd}%",

  "settings.title": "Settings",
  "settings.language": "Language",
  "settings.appearance": "Appearance",
  "settings.themeLight": "Light mode",
  "settings.themeDark": "Dark mode",
  "sparkline.empty": "Finish a round and the curve will appear here",

  "common.loading": "Loading",
  "common.challenge": "{years} challenge",
  "common.fullMarkets": "24 global markets",
  "common.anonymous": "Anonymous",
  "common.loadFailedTitle": "Couldn't load this screen",
  "common.loadFailedBody": "Your connection may be unstable. Reload to get the latest version and try again.",
  "common.reload": "Reload",
  "common.slowLoading": "Still loading — check your connection speed.",

  "error.network": "Couldn't reach the server. Please try again in a moment.",
  "error.server": "We're having trouble connecting. Please try again shortly.",
  "error.badResponse": "Couldn't read the server response. Please try again in a moment.",
  "error.poll": "Couldn't load the next bar. Reconnecting.",
  "error.generic": "We're having trouble connecting. Please try again.",
  "error.roundNotFound": "This round no longer exists. Please start a new round.",
  "error.roundEnded": "This round already ended. Start the next one.",
  "error.roundState": "That action isn't available right now.",
  "error.sessionExpired": "Your game session expired. Start a new challenge.",
  "error.feedbackRate":
    "You're sending feedback too often. Please try again in 10 minutes.",
  "error.feedbackFailed": "Couldn't send your feedback. Please try again in a moment.",
  "error.leaderboard": "Couldn't load the leaderboard.",
  "error.player": "Couldn't load these stats.",
  "error.note":
    "This record predates the detailed metrics update. New games will fill them in.",
} as const;

type MessageKey = keyof typeof en;

const ko: Record<MessageKey, string> = {
  "app.brand": "타이밍 드릴",
  "app.title": "타이밍 드릴 — 블라인드 차트 타이밍 훈련",
  "app.skip": "본문으로 바로가기",
  "app.footer":
    "가상 시드 1,000만원 · 슬리피지 0.5% · 승·패 모두 익명 기록 · 새로고침 후에도 유지돼요",
  "app.recovery.roundLostTitle": "진행하던 라운드 연결이 끊어졌어요",
  "app.recovery.roundLostBody":
    "지금까지 쌓은 자산과 누적 일수는 그대로 유지돼요. 이어서 새 라운드를 시작할게요.",
  "app.recovery.roundLostCta": "새 라운드 시작하기",
  "app.recovery.sessionTitle": "게임 세션이 만료됐어요",
  "app.recovery.sessionBody": "보안을 위해 새 챌린지를 시작해 주세요. 순위표는 그대로 남아 있어요.",
  "app.recovery.sessionCta": "새 챌린지 시작하기",
  "app.recovery.home": "처음으로",
  "app.errorRetry": "다시 시도하기",
  "app.loadingAria": "라운드를 준비하고 있어요",
  "app.loadingNote": "랜덤 종목과 시점을 고르고 있어요…",
  "app.finishStepsAria": "완주 화면 단계",
  "app.finishStepChart": "마지막 차트",
  "app.finishStepResult": "완주 결과",
  "app.finishStepNicknameNeeded": "닉네임 등록 필요",

  "topbar.accountAria": "누적 계좌",
  "topbar.seed": "시드",
  "topbar.streakAria": "{count}연속 익절",
  "topbar.streak": "{count}연승",
  "topbar.navAria": "주요 메뉴",
  "topbar.leaderboard": "순위표",
  "topbar.replay": "내 기록",
  "topbar.feedback": "피드백",
  "topbar.home": "처음으로",
  "topbar.progressAria": "{years}년 챌린지 진행률",

  "lobby.eyebrow": "전 세계 24개 증시 블라인드 훈련",
  "lobby.headline1": "종목·날짜 모른 채,",
  "lobby.headline2": "차트만 보고 매매해요.",
  "lobby.desc": "과거 일봉으로 연습하고, {symbol}와 비교해 티어를 정해요.",
  "lobby.shortcutsAria": "키보드 단축키",
  "lobby.buySell": "매수·매도",
  "lobby.pass": "패스",
  "lobby.pause": "일시정지",
  "lobby.nextBar": "다음 봉",
  "lobby.periodTitle": "챌린지 기간",
  "lobby.periodNote": "목표 {days}일 · S&P {pct}",
  "lobby.periodAria": "챌린지 기간",
  "lobby.years1": "1년",
  "lobby.years1Caption": "250거래일 · 스피드전",
  "lobby.years3": "3년",
  "lobby.years3Caption": "750거래일 · 밸런스",
  "lobby.years5": "5년",
  "lobby.years5Caption": "1,250거래일 · 챌린지",
  "lobby.years10": "10년",
  "lobby.years10Caption": "2,500거래일 · 마라톤",
  "lobby.speedTitle": "봉 진행 속도",
  "lobby.speedAria": "봉 진행 방식",
  "lobby.mode1": "1초",
  "lobby.mode1Caption": "1초마다 새 일봉이 열려요",
  "lobby.mode3": "3초",
  "lobby.mode3Caption": "3초마다 새 일봉이 열려요",
  "lobby.mode5": "5초",
  "lobby.mode5Caption": "5초마다 새 일봉이 열려요",
  "lobby.modeManual": "수동",
  "lobby.modeManualCaption": "버튼을 누를 때마다 진행해요",
  "lobby.resume": "이어하기 {days}/{target}일",
  "lobby.startNew": "새 챌린지 (초기화)",
  "lobby.start": "{years} · {mode} — 드릴 시작하기",
  "lobby.startGameOver": "{years} · {mode} — 새 챌린지 시작하기",
  "lobby.martingale":
    "마틴게일 베팅 · 매 라운드 10,000원부터 시작해 패배하면 2배, 승리하면 기본 배팅으로 리셋 (자본이 부족하면 전액)",

  "arena.stockAria": "종목 정보",
  "arena.now": "지금",
  "arena.undisclosedName": "종목과 날짜는 결정 후 공개해요",
  "arena.undisclosedMarket": "비공개",
  "arena.elapsedBars": "경과 봉",
  "arena.decisionPoint": "선택 시점",
  "arena.bet": "배팅금",
  "arena.exitSell": "매도가",
  "arena.exitPass": "패스가",
  "arena.tradingPanelAria": "트레이딩 패널",

  "chart.pause": "일시정지",
  "chart.resume": "이어서 보기",
  "chart.viewAria": "차트 보기",
  "chart.full": "전체 흐름",
  "chart.trade": "매수·매도 확대",
  "chart.maLegend": "이동평균선",
  "chart.maLabel": "이평선",
  "chart.pauseNotice": "일시정지 중이에요. 매매는 이어서 본 뒤에 할 수 있어요.",
  "chart.pauseBadge": "일시정지",
  "chart.pauseFrozen": "시간이 멈춰 있어요",
  "chart.close": "종가",
  "chart.vsBase": "{base} 대비",
  "chart.buyPrice": "매수가",

  "decision.aria": "매매 결정",
  "decision.pausedHint": "일시정지 중이에요. 이어서 본 뒤 매매해 주세요.",
  "decision.manualHint": "수동 진행 · 전량 체결 · 슬리피지 {slippage}%",
  "decision.manualHintBet": "수동 진행 · {amount} 배팅 · 슬리피지 {slippage}%",
  "decision.sellHint": "현재가 기준 전량 매도 · 슬리피지 {slippage}%",
  "decision.sellHintBet": "현재가 기준 {amount} 매도 · 슬리피지 {slippage}%",
  "decision.buyHint": "전량 체결 · 슬리피지 {slippage}%",
  "decision.buyHintBet": "{amount} 배팅 · 슬리피지 {slippage}%",
  "decision.advance": "다음 봉 넘기기",
  "decision.advanceNote": "버튼을 누를 때마다 다음 봉이 열려요",
  "decision.buy": "매수",
  "decision.sell": "매도",
  "decision.pass": "패스",
  "decision.aiPlay": "AI에게 맡기기",
  "decision.aiStop": "제가 할게요",
  "decision.aiHint": "AI가 플레이 중이에요 · 20일 상승 확률 {prob} · 기대 {exp}",
  "decision.aiHintRatio5": "AI가 플레이 중이에요 · 5일 기대수익률 {exp}",
  "decision.aiWaiting": "AI가 진입 신호를 기다리고 있어요…",
  "decision.aiLlmBuyOk": "LLM 게이트 진입 허용",
  "decision.aiLlmBuyBlocked": "LLM 게이트 진입 차단",
  "decision.aiLlmSellOk": "LLM 게이트 매도 허용",
  "decision.aiLlmHold": "LLM 게이트 패닉 매도 차단",
  "decision.aiLlmAbstain": "LLM 기권 (퀀트 단독)",
  "livepaper.title": "실전 모의투자",
  "livepaper.subtitle": "실제 미국 데이터 · 가상자본 1,000만원 · 서버 실행",
  "livepaper.empty": "매매 내역이 아직 없어요. 첫 판단이 나오면 여기에 보여드려요.",
  "livepaper.error": "잠시 연결이 어려워요. 조금 뒤에 새로고침해 주세요.",
  "livepaper.refresh": "새로고침",
  "livepaper.holding": "보유 중",
  "livepaper.cash": "관망 중",
  "livepaper.modelOff": "서버에 AI 모델이 아직 없어요. 로컬 서버에서 실행해 주세요.",
  "livepaper.running": "판단 중이에요",
  "livepaper.lastRun": "마지막 판단",

  "hud.noPositionAria": "보유 중인 포지션 없음",
  "hud.position": "포지션",
  "hud.waiting": "대기 중",
  "hud.emptyNote": "매수하면 실시간 손익을 보여드려요",
  "hud.holding": "보유 중",
  "hud.barCount": "{count}봉째",
  "hud.autoExit": "자동 청산까지 {count}봉",
  "hud.remaining": "남은 {count}봉",

  "reveal.aria": "해답",
  "reveal.turnReturn": "이번 턴 수익률",
  "reveal.betOf": "배팅 {amount}",
  "reveal.nextBet": "다음 판 배팅금",
  "reveal.betReset": "승리 · 기본 배팅으로 리셋",
  "reveal.betDoubled": "손실 · 다음 판 2배",
  "reveal.betKept": "관망 · 배팅 유지",
  "reveal.lossStreak": "연패 {count}회",
  "reveal.noEffect": "반영 없음",
  "reveal.notRecorded": "기록에 반영하지 않아요",
  "reveal.notEntered": "진입하지 않았어요",
  "reveal.periodUsed": "소모한 기간",
  "reveal.tradingDays": "{count}거래일",
  "reveal.heldOf": "그중 보유 {count}",
  "reveal.noBuy": "매수 없이 관망",
  "reveal.verdict": "판정",
  "reveal.autoClosed": "자동 청산",
  "reveal.instant": "즉시 청산",
  "reveal.manual": "직접 결정",
  "reveal.fillPrice": "체결가",
  "reveal.slippageNote": "슬리피지 반영가",
  "reveal.futureHigh": "미래 최고 도달",
  "reveal.futureLow": "미래 최저 도달",
  "reveal.nextRound": "다음 라운드",
  "reveal.finishResult": "완주 결과 보기",
  "reveal.restart": "새 챌린지 시작하기",

  "tracker.aria": "진행 기록",
  "tracker.title": "이번 챌린지",
  "tracker.streak": "{count}연승",
  "tracker.days": "{done} / {total}",
  "tracker.chartAria": "누적 수익률 {pct} 추이",
  "tracker.assetTrend": "자산 추이",
  "tracker.winRate": "승률",
  "tracker.trades": "거래",
  "tracker.tradeCount": "{count}회",
  "tracker.rounds": "라운드",
  "tracker.recent": "최근 라운드",
  "tracker.empty": "아직 확정된 라운드가 없어요",
  "tracker.hotkeysAria": "키보드 단축키",
  "tracker.buySell": "매수·매도",
  "tracker.pass": "패스",
  "tracker.pause": "일시정지",
  "tracker.nextBar": "다음 봉",
  "tracker.nextRound": "다음 라운드",

  "action.SELL": "매도",
  "action.PASS": "패스",
  "action.AUTO_SELL": "자동 매도",
  "action.AUTO_PASS": "자동 패스",
  "action.BUY": "매수",

  "finish.aria": "완주 결과",
  "finish.chartPaneAria": "완주 차트",
  "finish.chartTabsAria": "차트 보기",
  "finish.equityTab": "전체 자산 곡선",
  "finish.roundTab": "마지막 라운드",
  "finish.equityAria": "전체 자산 수익률 곡선",
  "finish.roundAria": "마지막 라운드 종가 흐름",
  "finish.equityCaption": "누적 자산 수익률",
  "finish.roundCaption": "마지막 라운드 종가",
  "finish.bars": "{count}봉",
  "finish.nickname": "닉네임",
  "finish.nicknamePlaceholder": "비우면 아무개로 기록돼요",
  "finish.saving": "저장 중…",
  "finish.saveName": "이름 저장하기",
  "finish.registerNickname": "닉네임 등록",
  "finish.changeNickname": "닉네임 변경",
  "finish.retryRecord": "다시 기록하기",
  "finish.recording": "기록을 남기고 있어요…",
  "finish.leaderboard": "순위표 보기",
  "finish.myStats": "내 누적 통계",
  "finish.share": "결과 공유하기",
  "finish.done": "완료",

  "tier.eyebrow": "누적 티어",
  "tier.promoted": "승급",
  "tier.demoted": "강등",
  "tier.atRisk": "강등 위기",
  "tier.updateAria": "누적 티어 변동",
  "tier.pendingAria": "보류된 누적 티어",
  "tier.pending": "보류",
  "tier.pendingCta": "닉네임 등록하고 티어 쌓기",
  "tier.myAria": "내 누적 티어",
  "tier.unregisteredAria": "누적 티어 안내",
  "tier.unregistered": "미등록",
  "tier.emptyBody":
    "아직 이 기기에 연결된 닉네임이 없어요. 챌린지를 완주하고 닉네임을 등록하면 티어와 전적이 계속 쌓여요.",
  "tier.cardAria": "{name} 누적 티어",
  "tier.heading": "내 누적 티어",
  "tier.headingStats": "누적 티어",
  "tier.rankOf": "{total}명 중 {rank}위",
  "tier.firstRank": "첫 랭크",
  "tier.played": "완주",
  "tier.wins": "승리",
  "tier.streak": "연승",
  "tier.peak": "최고",
  "tier.playedValue": "{count}판",
  "tier.winsValue": "{count}승",
  "tier.streakValue": "{count}연승",
  "tier.maxTier": "최고 티어",
  "tier.lpToNext": "다음 티어까지 {lp} LP",
  "tier.progressAria": "{tier} 진행률",
  "tier.recordMeta": "{games}판 {wins}승",
  "tier.streakMeta": "{count}연승 중",

  "nickname.defaultUnavailable":
    "디폴트 닉네임으로는 티어가 쌓이지 않아요. 다른 이름을 입력해 주세요.",
  "nickname.taken": "이미 사용 중인 닉네임이에요. 다른 이름을 입력해 주세요.",
  "nickname.checkError": "닉네임을 확인하지 못했어요. 다시 시도해 주세요.",
  "nickname.tooShort": "2자 이상 입력해 주세요.",
  "nickname.defaultNotAllowed": "디폴트 닉네임은 사용할 수 없어요. 다른 이름을 입력해 주세요.",
  "nickname.saveError": "닉네임을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  "nickname.recoverNameShort": "복구할 닉네임을 2자 이상 입력해 주세요.",
  "nickname.recoverCodeRequired": "복구 코드를 입력해 주세요. 예: TD-123456-K",
  "nickname.recoverMismatch": "닉네임 또는 복구 코드가 맞지 않아요.",
  "nickname.recoverError": "복구하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  "nickname.copyError": "복사하지 못했어요. 코드를 직접 적어 주세요.",
  "nickname.deviceLinked":
    "이 기기에는 이미 다른 닉네임이 연결돼 있어요. 먼저 그 닉네임을 정리해 주세요.",
  "nickname.registeredTitle": "닉네임 등록 완료",
  "nickname.recoveredTitle": "티어 연결 완료",
  "nickname.successBody": "{name} 님의 티어와 전적이 이 기기에 연결됐어요.",
  "nickname.tierSummary": "{grade} · 누적 {rating} LP",
  "nickname.promotedSuffix": " · 승급!",
  "nickname.profileRank": "{total}명 중 {rank}위",
  "nickname.firstRank": "첫 랭크",
  "nickname.recoveryCodeLabel": "복구 코드 · 새 기기에서 필요해요",
  "nickname.copied": "복사됨",
  "nickname.copy": "복사하기",
  "nickname.confirm": "확인",
  "nickname.registerTitle": "닉네임을 등록할까요?",
  "nickname.changeTitle": "닉네임 변경",
  "nickname.recoverTitle": "기존 닉네임 복구",
  "nickname.registerDesc":
    "닉네임을 정하면 이번 판부터 티어와 전적이 닉네임을 따라다녀요.",
  "nickname.changeDesc": "새 닉네임으로 바꾸면 이 기기의 티어와 전적도 함께 이동해요.",
  "nickname.recoverDesc": "새 기기에서 복구 코드로 누적 티어를 이어갈 수 있어요.",
  "nickname.closeAria": "닉네임 등록 닫기",
  "nickname.tabsAria": "닉네임 설정 방식",
  "nickname.newTab": "새 닉네임",
  "nickname.recoverTab": "복구 코드",
  "nickname.nameLabel": "닉네임",
  "nickname.namePlaceholder": "2~12자, 예: 차트장인",
  "nickname.checking": "사용 가능한지 확인하고 있어요…",
  "nickname.later": "나중에",
  "nickname.registering": "등록 중…",
  "nickname.register": "닉네임 등록",
  "nickname.laterNote":
    "나중에를 누르면 이번 판은 아무개로 남고 티어에 반영되지 않아요.",
  "nickname.changeNote": "변경한 닉네임은 이번 완주 기록과 누적 티어에 함께 반영돼요.",
  "nickname.recoverNamePlaceholder": "복구할 닉네임",
  "nickname.recoveryCodeField": "복구 코드",
  "nickname.codeHint": "닉네임을 처음 등록할 때 한 번만 보여주는 코드예요.",
  "nickname.cancel": "취소",
  "nickname.recovering": "확인 중…",
  "nickname.recoverCta": "티어 연결",
  "nickname.recoverNote":
    "복구 코드를 잃어버렸다면 이 기기에서는 새 닉네임으로 다시 시작해야 해요.",
  "nickname.previewConflict":
    "이미 사용 중인 닉네임이에요. 다른 이름을 정하면 티어를 반영할 수 있어요.",
  "nickname.previewWin":
    "아무개 상태에서는 티어가 쌓이지 않아요. 닉네임을 정하면 이번 판(+{lp} LP)부터 티어가 이어져요.",
  "nickname.previewGeneric":
    "아무개 상태에서는 티어가 쌓이지 않아요. 닉네임을 정하면 지금부터 티어와 전적이 계속 따라다녀요.",

  "shutter.prevDay": "전일",

  "cutin.profit": "수익 실현 {pct}",
  "cutin.autoProfit": "자동 익절",
  "cutin.bigProfit": "대박 익절",
  "cutin.dropDefense": "하락 방어",
  "cutin.worstAvoided": "최악 {pct} 회피",
  "cutin.challengeComplete": "챌린지 완주",
  "cutin.challengeCompleteSub": "완주 결과를 확인해 보세요",

  "result.heading": "{years} 완주 결과",
  "result.win": "승리",
  "result.loss": "패배",
  "result.compare": "내 누적 수익률 {mine} · S&P 500 {years} {bench} 대비",
  "result.note": "{name} 기준 · 누적 {days} · 초과 수익 {alpha}",
  "result.raceAria": "나와 S&P 500 수익률 비교",
  "result.me": "나",
  "result.statsTrades": "총 거래",
  "result.tradesValue": "{count}회",
  "result.statsWinRate": "매수 승률",
  "result.statsRounds": "플레이 라운드",
  "result.disposition": "매매 성향",
  "result.avgWinHold": "익절 평균 보유",
  "result.avgLossHold": "손절 평균 보유",
  "result.days": "{count}일",
  "result.rank": "내 순위",
  "result.rankValue": "{rank}위",
  "result.ofPlayers": "/ {count}명",
  "result.topPrefix": "(상위 ",
  "result.topPercent": "(상위 {pct}%)",
  "result.alphaFlash": "알파 돌파",

  "feedback.aria": "개발자 피드백 보내기",
  "feedback.title": "피드백 보내기",
  "feedback.desc": "불편한 점이나 좋은 아이디어를 알려주세요.",
  "feedback.close": "닫기",
  "feedback.typesAria": "피드백 유형",
  "feedback.bug": "버그 제보",
  "feedback.idea": "개선 제안",
  "feedback.other": "기타 의견",
  "feedback.doneTitle": "소중한 의견을 보냈어요",
  "feedback.doneBody": "확인하는 대로 살펴볼게요. 도와주셔서 고마워요!",
  "feedback.doneClose": "닫기",
  "feedback.message": "내용",
  "feedback.placeholder": "어디에서 무엇이 불편했는지 알려주시면 빨리 고칠 수 있어요.",
  "feedback.minLength": "{count}자 이상 입력해 주세요",
  "feedback.email": "답장 받을 이메일 (선택)",
  "feedback.emailPlaceholder": "메일 주소를 남기면 답장드릴 수 있어요",
  "feedback.honeypot": "웹사이트",
  "feedback.send": "보내기",
  "feedback.sending": "보내는 중...",
  "feedback.retry": "다시 보내기",
  "feedback.note": "닉네임 · 현재 화면 · 화면 크기 정도만 함께 보내져요.",
  "feedback.errorGeneric": "잠시 연결이 어려워요. 조금 뒤에 다시 보내주세요.",

  "shutter.marketSearch": "종목 탐색 중",
  "shutter.status0": "전 세계 24개 증시 탐색 중",
  "shutter.status1": "과거 일봉 구간 무작위 추출 중",
  "shutter.status2": "서버 연결 중 · 곧 시작해요",
  "shutter.marketScan": "{market} 탐색",
  "shutter.ready": "차트 준비 완료",
  "shutter.synced": "블라인드 차트 동기화 완료",
  "shutter.undisclosedStock": "비공개 종목",
  "shutter.undisclosedTime": "비공개 시점",
  "shutter.labelMarket": "시장",
  "shutter.labelTime": "시점",
  "shutter.labelRule": "규칙",
  "shutter.rule": "{bars}봉 · {mode}",
  "shutter.era": "{year}년 구간",
  "shutter.event1999": "1999 · 닷컴 버블",
  "shutter.event2008": "2008 · 글로벌 금융위기",
  "shutter.event2016": "2016 · 브렉시트",
  "shutter.event2020": "2020 · 팬데믹 급락장",
  "shutter.event2022": "2022 · 금리 인상기",
  "shutter.event2024": "2024 · 기술주 랠리",

  "preview.undisclosed": "비공개",
  "preview.meta": "{years} 목표 · S&P 500 {pct} · {mode}",
  "preview.buy": "매수",
  "preview.upBuy": "상승 · 매수",
  "preview.downSell": "하락 · 매도",
  "preview.reveal": "결정 직후 종목·날짜 공개",

  "week52.title": "52주 가격 위치",
  "week52.low": "최저",
  "week52.current": "현재",
  "week52.high": "최고",
  "week52.ariaText": "52주 최저 {low}, 최고 {high} 중 {pct}%",

  "lb.aria": "타이밍 드릴 순위표",
  "lb.backAria": "이전 화면으로 돌아가기",
  "lb.title": "순위표",
  "lb.searchPlaceholder": "닉네임으로 통계 보기",
  "lb.searchAria": "닉네임 검색",
  "lb.viewStats": "통계 보기",
  "lb.mine": "내 통계",
  "lb.mineTitle": "내 닉네임으로 통계 보기",
  "lb.yearsAria": "챌린지 기간",
  "lb.periodAria": "집계 기간",
  "lb.filterLabel": "집계",
  "lb.periodToday": "오늘",
  "lb.periodWeek": "이번 주",
  "lb.periodMonth": "이번 달",
  "lb.periodAll": "전체",
  "lb.count": "총 {count}건",
  "lb.countPrefix": "총 ",
  "lb.countSuffix": "건",
  "lb.avg": "평균 {pct}",
  "lb.avgPrefix": "평균 ",
  "lb.winRate": "승률 {pct}",
  "lb.winRateLabel": "승률",
  "lb.loadingAria": "불러오는 중",
  "lb.empty": "아직 이 기간의 기록이 없어요.",
  "lb.emptyHint": "첫 기록을 남겨보세요!",
  "lb.rowMeta": "{mode} · 거래 {trades}회 · {time}",
  "lb.nicknameTitle": "{name}의 통계 보기",
  "lb.meFooter": "내 순위 {rank} / {total}명",
  "lb.top": "상위 {pct}%",
  "lb.win": "승",
  "lb.loss": "패",
  "lb.justNow": "방금 전",
  "lb.minutesAgo": "{count}분 전",
  "lb.hoursAgo": "{count}시간 전",
  "lb.daysAgo": "{count}일 전",
  "lb.boardAria": "순위표 종류",
  "lb.boardRecords": "완주 기록",
  "lb.boardTier": "누적 티어",
  "lb.tierCountPrefix": "티어 플레이어 ",
  "lb.tierCountSuffix": "명",
  "lb.tierNote": "닉네임을 등록한 기기만 집계돼요",
  "lb.tierRankNote": "상위 LP가 1위",
  "lb.tierEmpty": "아직 누적 티어가 있는 플레이어가 없어요.",
  "lb.tierEmptyHint": "챌린지를 완주하고 닉네임을 등록하면 여기에 이름이 올라가요.",
  "lb.tierRowMeta": "{games}판 · {wins}승 · 최고 {peak}",
  "lb.tierWinStreak": "{count}연승",
  "lb.tierMeFooter": "내 티어 {rank} / {total}명",
  "lb.tierError": "누적 티어를 불러오지 못했어요.",
  "lb.lp": "{value} LP",

  "ps.aria": "{name}의 통계",
  "ps.title": "{name}의 통계",
  "ps.mine": "내 통계",
  "ps.subtitle": "로그인 없는 공개 프로필 · 같은 닉네임의 기록이 함께 집계돼요.",
  "ps.searchPlaceholder": "다른 닉네임 통계 보기",
  "ps.searchAria": "닉네임 검색",
  "ps.viewStats": "통계 보기",
  "ps.yearsAria": "챌린지 기간 필터",
  "ps.yearsLabel": "기간",
  "ps.yearsAll": "전체 기간",
  "ps.yearsSheetTitle": "챌린지 기간",
  "ps.yearsClose": "기간 선택 닫기",
  "ps.loadingAria": "불러오는 중",
  "ps.emptyTitle": "아직 완주 기록이 없어요.",
  "ps.emptyBody": "챌린지를 완주하면 이 닉네임의 통계가 자동으로 쌓여요.",
  "ps.kpiRuns": "완주",
  "ps.kpiRunsValue": "{count}판",
  "ps.kpiWinRate": "S&P500 승률",
  "ps.kpiBestTier": "최고 티어",
  "ps.kpiAvgExcess": "평균 초과수익",
  "ps.kpiPercentile": "전체 위치",
  "ps.kpiTop": "상위 {pct}%",
  "ps.kpiMdd": "최대 낙폭",
  "ps.traitsTitle": "매매 성향",
  "ps.traitsBadge": "Level A · 최근 기록부터 적용",
  "ps.payoff": "평균 손익비",
  "ps.archetype": "매매 성향",
  "ps.collecting": "기록 수집 중",
  "ps.dodge": "패스 회피율",
  "ps.traitHint": "총 거래 {trades}회 · {runs}판의 세부 지표가 있어요.",
  "ps.growthTitle": "성장 추이",
  "ps.growthBadge": "연환산 초과수익률 · 회색 점선은 최근 5판 평균",
  "ps.modeTitle": "속도별 상성",
  "ps.modeBadge": "직감형과 숙고형",
  "ps.yearTitle": "기간별 적성",
  "ps.yearBadge": "평균 수익률 · 티어 분포",
  "ps.scatterTitle": "거래 빈도와 수익률",
  "ps.scatterBadge": "점 하나가 완주 1판 · 초과수익 기준",
  "ps.levelbTitle": "라운드 DNA",
  "ps.levelbBadge": "Level B · {rounds}라운드 분석",
  "ps.mfe": "최대 평가익(MFE)",
  "ps.mae": "최대 평가손(MAE)",
  "ps.capture": "수익 포착률",
  "ps.levelbMetricAria": "라운드 DNA 정렬 기준",
  "ps.levelbMetricReturn": "수익률 기준",
  "ps.levelbMetricWinRate": "승률 기준",
  "ps.levelbMarketsTitle": "국가별",
  "ps.levelbMarketsCount": "{count}개국",
  "ps.levelbContextsTitle": "시장 상황별",
  "ps.levelbContextHint": "진입 시점 60일 추세",
  "ps.levelbCaptionWinRate": "{rounds}라운드 · 평균 수익률 {ret}",
  "ps.recentTitle": "최근 완주",
  "ps.recentBadge": "최대 8판",
  "ps.recentMeta": "{years} · 거래 {trades}회 · {date}",
  "ps.captionRuns": "{runs}판 · 승률 {pct}%",
  "ps.captionRounds": "{rounds}라운드 · 승률 {pct}%",
  "ps.growthNeedMore": "3판 이상 완주하면 실력 변화 추이가 더 정확해져요.",
  "ps.growthUp": "처음보다 최근 연환산 초과수익이 {diff}p 좋아졌어요.",
  "ps.growthDown": "최근 초과수익이 {diff}p 낮아졌어요. 잠깐 쉬어가도 좋아요.",
  "ps.growthFlat": "초과수익 흐름이 꾸준히 유지되고 있어요.",
  "ps.freqNeedMore": "거래 빈도와 성적의 관계를 보려면 기록이 더 필요해요.",
  "ps.freqNoSpread": "참여율이 다양한 판이 쌓이면 과매매 여정을 알 수 있어요.",
  "ps.freqLowBetter": "거래를 아낀 판의 승률이 더 높아요 ({low}% 대 {high}%).",
  "ps.freqHighBetter": "적극적으로 거래한 판의 승률이 더 높아요 ({high}% 대 {low}%).",
  "ps.freqSame": "거래 빈도와 승률의 뚜렷한 차이는 아직 없어요.",

  "charts.trendEmpty": "완주가 쌓이면 추이가 그려져요.",
  "charts.trendAria": "최근 {count}판의 연환산 초과수익률 추이",
  "charts.trendPoint": "{date} · {years} · {ret}",
  "charts.barsEmpty": "비교할 기록이 없어요.",
  "charts.scatterEmpty": "완주 기록이 쌓이면 분포가 보여요.",
  "charts.scatterAria": "거래 참여율과 연환산 초과수익률 분포",
  "charts.scatterPoint": "참여율 {pct}% · 초과수익 {ret} · {years}",
  "charts.scatterX": "거래 참여율",
  "charts.scatterY": "연환산 초과수익률",
  "charts.scatterWin": "승리",
  "charts.scatterLoss": "패배",

  "replay.aria": "내 플레이 기록",
  "replay.title": "내 플레이 기록",
  "replay.desc":
    "결정한 종목과 매수·매도 시점을 결과 화면처럼 다시 볼 수 있어요. 기록은 서버로 보내지 않고 이 브라우저에만 남아요.",
  "replay.back": "게임으로 돌아가기",
  "replay.emptyTitle": "아직 저장된 라운드가 없어요",
  "replay.emptyBody":
    "라운드를 하나 끝내면 여기에 기록이 쌓여요. 서버로 올리지 않고 이 기기에만 보관해요.",
  "replay.start": "게임 시작하기",
  "replay.listAria": "저장된 라운드",
  "replay.prevRecord": "이전 기록",
  "replay.nextRecord": "다음 기록",
  "replay.decidedAt": "{date}에 선택",
  "replay.buyDate": "매수일",
  "replay.noBuy": "매수 없음",
  "replay.sellDate": "매도일",
  "replay.passDate": "패스한 날",
  "replay.holding": "보유 기간",
  "replay.tradingDays": "{count}거래일",
  "replay.turnReturn": "이번 턴 수익률",

  "shared.errorDocTitle": "결과를 찾을 수 없어요 · 타이밍 드릴",
  "shared.errorTitle": "공유된 결과를 찾을 수 없어요",
  "shared.errorBody":
    "링크가 끊겼거나 일부만 복사된 것 같아요. 타이밍 드릴에서 새 챌린지를 시작해 보세요.",
  "shared.errorCta": "타이밍 드릴 시작하기",
  "shared.headerCta": "나도 도전하기",
  "shared.finalAccountAria": "공유된 최종 계좌",
  "shared.finalCapital": "{name}님의 최종 자산",
  "shared.cumulativeReturn": "누적 {pct}",
  "shared.cumulativeDays": "누적 {days}",
  "shared.progressAria": "{years} 챌린지 완주",
  "shared.resultAria": "{name}님의 완주 결과",
  "shared.heading": "{name}님의 {years} 완주 결과 · {mode}",
  "shared.cta": "나도 도전해 보기",
  "shared.title": "{name}님의 {years} 완주 결과 · 타이밍 드릴",

  "share.aria": "결과 공유하기",
  "share.title": "결과 공유하기",
  "share.note": "링크를 공유하면 내 완주 기록과 매매 성향 리포트를 함께 볼 수 있어요.",
  "share.previewAria": "공유 카드 미리보기",
  "share.previewTop": "타이밍 드릴 · {years}",
  "share.previewHint": "카톡에 붙여넣으면 성향 미리보기와 함께 내 기록이 열려요.",
  "share.summaryPlayer": "{name} · {years} 챌린지 ({mode})",
  "share.summaryAlpha": "S&P 500 대비 {pct}",
  "share.summaryTrades": "거래 {trades}회 · 승률 {pct}%",
  "share.summaryMdd": "MDD -{pct}%",
  "share.linkLabel": "공유할 결과 링크",
  "share.linkAria": "공유할 결과 페이지 주소",
  "share.linkCopied": "복사했어요",
  "share.copyLink": "링크 복사",
  "share.linkNote": "카톡으로 보내면 결과 미리보기와 함께 내 기록이 열려요.",
  "share.imageSaved": "저장했어요",
  "share.saveImage": "이미지 저장하기",
  "share.shareLink": "링크 공유하기",
  "share.copied": "복사했어요",
  "share.copyText": "요약 텍스트 복사하기",
  "share.copyLinkError": "링크를 복사하지 못했어요. 주소를 길게 눌러 복사해 주세요.",
  "share.copyTextError": "클립보드에 복사하지 못했어요.",
  "share.summaryTitle": "[타이밍 드릴] {name}님의 {years} 챌린지 ({mode})",
  "share.summaryLine": "{tier} · {result} {ret} (S&P 500 대비 {alpha}){rank}",
  "share.summaryRank": " · {rank}위/{total}명(상위 {pct}%)",
  "share.summaryTop": " · 상위 {pct}%",
  "share.summaryStyle": "매매 성향 {tag} · 거래 {trades}회(승률 {pct}%) · MDD -{mdd}%",
  "share.imageBrand": "타이밍 드릴",
  "share.imageSub": "{years} 챌린지 · {mode}",
  "share.imageResult": "{result} {ret}",
  "share.imageMeta": "{tier} · S&P 500 대비 {alpha}",
  "share.imageFoot": "매매 성향 {tag} · 거래 {trades}회(승률 {pct}%) · MDD -{mdd}%",

  "settings.title": "설정",
  "settings.language": "언어",
  "settings.appearance": "화면 모드",
  "settings.themeLight": "라이트 모드",
  "settings.themeDark": "다크 모드",
  "sparkline.empty": "기록이 쌓이면 곡선이 그려져요",

  "common.loading": "불러오는 중",
  "common.challenge": "{years} 챌린지",
  "common.fullMarkets": "전 세계 24개 증시",
  "common.anonymous": "아무개",
  "common.loadFailedTitle": "화면을 불러오지 못했어요",
  "common.loadFailedBody": "네트워크 연결이 불안정할 수 있어요. 새로고침하면 최신 버전을 받아 다시 시도할 수 있어요.",
  "common.reload": "새로고침",
  "common.slowLoading": "로딩이 오래 걸리고 있어요. 연결 속도를 확인해 주세요.",

  "error.network": "서버에 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요.",
  "error.server": "잠시 연결이 어려워요. 조금 뒤에 다시 시도해 주세요.",
  "error.badResponse": "서버 응답을 읽지 못했어요. 잠시 뒤에 다시 시도해 주세요.",
  "error.poll": "새 봉을 불러오지 못했어요. 다시 연결할게요.",
  "error.generic": "잠시 연결이 어려워요. 다시 시도해 주세요.",
  "error.roundNotFound": "라운드를 찾지 못했어요. 새 라운드를 시작해 주세요.",
  "error.roundEnded": "이미 끝난 라운드예요. 다음 라운드를 시작해 주세요.",
  "error.roundState": "지금은 그 요청을 할 수 없어요.",
  "error.sessionExpired": "게임 세션이 만료됐어요. 새 챌린지를 시작해 주세요.",
  "error.feedbackRate": "피드백을 너무 자주 보내셨어요. 10분 뒤에 다시 보내주세요.",
  "error.feedbackFailed": "메일을 보내지 못했어요. 잠시 뒤에 다시 시도해 주세요.",
  "error.leaderboard": "순위표를 불러오지 못했어요.",
  "error.player": "통계를 불러오지 못했어요.",
  "error.note": "이 기록은 업그레이드 이전 판이라 세부 지표가 없어요. 새 게임부터 채워져요.",
};

const MESSAGES: Record<Locale, Record<MessageKey, string>> = { en, ko };

const HANGUL = /[가-힣]/;

function normalizeLocale(raw: string | null): Locale | null {
  if (raw === null) return null;
  const value = raw.replace(/^"|"$/g, "");
  return value === "en" || value === "ko" ? value : null;
}

export function readStoredLocale(): Locale {
  if (typeof window === "undefined") return "en";
  try {
    return normalizeLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY)) ?? "en";
  } catch {
    return "en";
  }
}

let current: Locale = readStoredLocale();
const listeners = new Set<() => void>();

function applyLocaleToDom(locale: Locale): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
}

applyLocaleToDom(current);

export function getLocale(): Locale {
  return current;
}

export function setLocale(locale: Locale): void {
  if (locale === current) return;
  current = locale;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, JSON.stringify(locale));
  } catch {
    // 저장소가 막혀도 현재 세션 동안은 언어가 유지된다.
  }
  applyLocaleToDom(locale);
  listeners.forEach((listener) => listener());
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LOCALE_CHANGE_EVENT, { detail: locale }));
  }
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getLocale, () => "en" as Locale);
}

/** `{name}` 자리표시자를 값으로 치환한다. */
const EN_SINGULAR_NOUNS: Record<string, string> = {
  trades: "trade",
  runs: "run",
  rounds: "round",
  bars: "bar",
  days: "day",
  players: "player",
  wins: "win",
  characters: "character",
  markets: "market",
  games: "game",
  holds: "hold",
  steps: "step",
};

/** 영어권에서 `1 trades`처럼 어색해지는 복수형을 문장 단위로 바로잡는다. */
function pluralizeEnglish(text: string): string {
  return text
    .replace(/\b1 trading days\b/g, "1 trading day")
    .replace(/\b1 ([a-z]+)s\b/g, (match, stem: string) =>
      EN_SINGULAR_NOUNS[`${stem}s`] ? `1 ${stem}` : match,
    );
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  let text: string = MESSAGES[current][key];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return current === "en" ? pluralizeEnglish(text) : text;
}

function localeTag(): string {
  return current === "ko" ? "ko-KR" : "en-US";
}

export function formatNumber(value: number, digits = 0): string {
  return value.toLocaleString(localeTag(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatInteger(value: number): string {
  return Math.round(value).toLocaleString(localeTag());
}

/** 주가처럼 소수점이 있을 수 있는 값을 현재 로케일 숫자 형식으로 보여준다. */
export function formatPrice(value: number): string {
  return value.toLocaleString(localeTag(), { maximumFractionDigits: 2 });
}

export function formatSignedPct(value: number, digits = 2): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

export function formatPct(value: number, digits = 1): string {
  return `${value.toFixed(digits)}%`;
}

/** 원화는 한국어에서 `1,000원`, 영어에서 `₩1,000`로 표시한다. */
export function formatKrw(value: number): string {
  const amount = formatInteger(value);
  return current === "ko" ? `${amount}원` : `₩${amount}`;
}

export function formatSignedKrw(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${formatKrw(Math.abs(value))}`;
}

export function formatDays(value: number): string {
  const count = formatInteger(value);
  return current === "ko" ? `${count}일` : `${count} ${value === 1 ? "day" : "days"}`;
}

export function formatTradingDays(value: number): string {
  const count = formatInteger(value);
  return current === "ko"
    ? `${count}거래일`
    : `${count} trading ${value === 1 ? "day" : "days"}`;
}

export function formatBars(value: number): string {
  const count = formatInteger(value);
  return current === "ko" ? `${count}봉` : `${count} ${value === 1 ? "bar" : "bars"}`;
}

export function formatTrades(value: number): string {
  const count = formatInteger(value);
  return current === "ko" ? `${count}회` : `${count} ${value === 1 ? "trade" : "trades"}`;
}

export function formatRuns(value: number): string {
  const count = formatInteger(value);
  return current === "ko" ? `${count}판` : `${count} ${value === 1 ? "run" : "runs"}`;
}

export function formatRounds(value: number): string {
  const count = formatInteger(value);
  return current === "ko" ? `${count}라운드` : `${count} ${value === 1 ? "round" : "rounds"}`;
}

export function formatYears(years: ChallengeYears): string {
  return current === "ko" ? `${years}년` : `${years}-year`;
}

/** "over 1 year"처럼 기간을 문장 안에서 자연스럽게 쓸 때의 표기. */
export function formatYearCount(years: number): string {
  return current === "ko" ? `${years}년` : `${years} ${years === 1 ? "year" : "years"}`;
}

export function formatRank(rank: number): string {
  return current === "ko" ? `${formatInteger(rank)}위` : `#${formatInteger(rank)}`;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(localeTag());
}

export function relativeTime(iso: string): string {
  const elapsed = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(elapsed)) return "";
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return t("lb.justNow");
  if (minutes < 60) return t("lb.minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("lb.hoursAgo", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return t("lb.daysAgo", { count: days });
  return formatDate(iso);
}

export function timingModeLabel(mode: TimingMode): string {
  if (mode === "manual") return t("lobby.modeManual");
  if (mode === "3s") return t("lobby.mode3");
  if (mode === "5s") return t("lobby.mode5");
  return t("lobby.mode1");
}

const TIER_LABELS: Record<Tier, { en: string; ko: Tier }> = {
  챌린저: { en: "Challenger", ko: "챌린저" },
  마스터: { en: "Master", ko: "마스터" },
  다이아몬드: { en: "Diamond", ko: "다이아몬드" },
  플래티넘: { en: "Platinum", ko: "플래티넘" },
  골드: { en: "Gold", ko: "골드" },
  실버: { en: "Silver", ko: "실버" },
  브론즈: { en: "Bronze", ko: "브론즈" },
};

export function tierLabel(tier: Tier): string {
  return current === "ko" ? tier : TIER_LABELS[tier]?.en ?? tier;
}

const MATCH_GRADE_EN: Record<string, string> = {
  압승: "Dominant win",
  대승: "Big win",
  우수: "Strong win",
  승리: "Win",
  석패: "Narrow loss",
  패배: "Loss",
  완패: "Heavy loss",
};

/** 서버가 한국어로 내려주는 단판 성과 등급. */
export function matchGradeLabel(grade: string): string {
  return current === "ko" ? grade : MATCH_GRADE_EN[grade] ?? grade;
}

/** 서버 LP 내역 칩(한국어)을 화면 언어에 맞게 바꾼다. */
export function lpChipLabel(chip: string): string {
  if (current === "ko") return chip;
  let match = chip.match(/^기본 (.+)$/);
  if (match) return `Base ${match[1]}`;
  match = chip.match(/^초과수익 (.+)$/);
  if (match) return `Excess ${match[1]}`;
  match = chip.match(/^(\d+)연승 (.+)$/);
  if (match) return `${match[1]}-win streak ${match[2]}`;
  match = chip.match(/^손실 보정 (.+)$/);
  if (match) return `Loss adjustment ${match[1]}`;
  match = chip.match(/^배치 ×(.+)$/);
  if (match) return `Placement ×${match[1]}`;
  return chip;
}

/** 디폴트 닉네임 상태의 서버 티어 미리보기 문구를 화면 언어에 맞게 바꾼다. */
export function tierPreviewMessage(message: string, lpDelta: number): string {
  if (!HANGUL.test(message)) return message;
  if (message.startsWith("이미 사용 중인 닉네임")) return t("nickname.previewConflict");
  if (message.includes("이번 판 승리")) {
    return t("nickname.previewWin", { lp: Math.abs(lpDelta) });
  }
  return current === "ko" ? message : t("nickname.previewGeneric");
}

const MARKET_EN: Record<Market, string> = {
  US: "United States",
  KR: "Korea",
  JP: "Japan",
  CN: "China",
  HK: "Hong Kong",
  TW: "Taiwan",
  IN: "India",
  SG: "Singapore",
  AU: "Australia",
  DE: "Germany",
  GB: "United Kingdom",
  FR: "France",
  CH: "Switzerland",
  NL: "Netherlands",
  IT: "Italy",
  ES: "Spain",
  SE: "Sweden",
  CA: "Canada",
  BR: "Brazil",
  MX: "Mexico",
  ZA: "South Africa",
  ID: "Indonesia",
  TR: "Türkiye",
  NZ: "New Zealand",
};

const MARKET_KO: Record<Market, string> = {
  US: "미국",
  KR: "한국",
  JP: "일본",
  CN: "중국",
  HK: "홍콩",
  TW: "대만",
  IN: "인도",
  SG: "싱가포르",
  AU: "호주",
  DE: "독일",
  GB: "영국",
  FR: "프랑스",
  CH: "스위스",
  NL: "네덜란드",
  IT: "이탈리아",
  ES: "스페인",
  SE: "스웨덴",
  CA: "캐나다",
  BR: "브라질",
  MX: "멕시코",
  ZA: "남아프리카",
  ID: "인도네시아",
  TR: "튀르키예",
  NZ: "뉴질랜드",
};

export function marketLabel(market: Market | undefined | null): string {
  if (!market) return current === "ko" ? "비공개" : "Hidden";
  return current === "ko" ? MARKET_KO[market] : MARKET_EN[market];
}

const MARKET_NAME_TO_EN: Record<string, string> = Object.fromEntries(
  (Object.keys(MARKET_KO) as Market[]).map((market) => [MARKET_KO[market], MARKET_EN[market]]),
);

/** 백엔드 Level B 그룹 라벨(시장명·장세)을 화면 언어에 맞게 바꾼다. */
export function playerGroupLabel(label: string): string {
  if (current === "ko") return label;
  if (label === "상승장") return "Bullish";
  if (label === "하락장") return "Bearish";
  if (label === "횡보장") return "Sideways";
  return MARKET_NAME_TO_EN[label] ?? label;
}

/** 기본 닉네임 `아무개`는 영어 화면에서만 Anonymous로 보여준다. */
export function displayNickname(name: string): string {
  if (current === "en" && name.trim() === "아무개") return t("common.anonymous");
  return name;
}

export function benchmarkDisplayName(name: string): string {
  if (current === "ko") return name;
  if (name.startsWith("S&P 500")) return "S&P 500 (estimated)";
  return name;
}

export function actionLabel(action: "SELL" | "PASS" | "AUTO_SELL" | "AUTO_PASS"): string {
  return t(`action.${action}`);
}

/** 서버가 한국어로 내려준 한 줄 평가를 영어 화면에서는 같은 규칙으로 다시 만든다. */
export function verdictText(result: DecisionResult): string {
  if (current === "ko") return result.verdict;
  const isSell = result.action === "SELL" || result.action === "AUTO_SELL";
  let text: string;
  if (isSell) {
    if (result.pnl_pct > 0 && result.best_price > 0 && result.exit_price >= result.best_price * 0.97) {
      text = "Great exit — almost right at the high.";
    } else if (result.pnl_pct > 0 && result.best_return_pct > result.pnl_pct + 1.0) {
      text = `You made a profit, but holding longer would have paid. It ran up to +${result.best_return_pct.toFixed(1)}%.`;
    } else if (result.pnl_pct <= 0 && result.worst_return_pct < result.pnl_pct - 1.0) {
      text = `Good stop-loss. It fell another ${Math.abs(result.worst_return_pct).toFixed(1)}% afterward.`;
    } else if (result.pnl_pct <= 0 && result.best_return_pct > 1.0) {
      text = `A painful stop-loss. It rebounded +${result.best_return_pct.toFixed(1)}% afterward.`;
    } else if (result.pnl_pct > 0) {
      text = `A small win, but you took it. Peak afterward was +${result.best_return_pct.toFixed(1)}%.`;
    } else {
      text = `Not a bad entry. The low afterward was ${result.worst_return_pct.toFixed(1)}%.`;
    }
  } else if (result.best_return_pct >= 1.5) {
    text = `Should've bought… it rose +${result.best_return_pct.toFixed(1)}% afterward.`;
  } else if (result.worst_return_pct <= -1.5) {
    text = `Good pass. It fell ${Math.abs(result.worst_return_pct).toFixed(1)}% afterward.`;
  } else {
    text = "No big change. Better luck next time.";
  }
  if (result.auto_closed) {
    text += result.instant
      ? " (Auto-sold because this was the latest point in time.)"
      : " (Auto-closed when time ran out.)";
  }
  return text;
}

const DISPOSITION_EN: Record<string, string> = {
  "#신중한_관망가": "#Cautious_Watcher",
  "#버티기_수행자": "#Hold_Steady",
  "#무패_스나이퍼": "#Undefeated_Sniper",
  "#손실_존버주의": "#Loss_Holder",
  "#칼손절_추세추종": "#Sharp_Cut_Trend_Follower",
  "#밸런스_트레이더": "#Balanced_Trader",
};

export function dispositionTagLabel(tag: string): string {
  return current === "ko" ? tag : DISPOSITION_EN[tag] ?? tag;
}

export function dispositionText(
  tag: string,
  avgLossHold: number,
  sourceMessage: string,
): string {
  if (current === "ko") return sourceMessage || deriveDispositionKo(tag, avgLossHold);
  const rounded = Math.round(avgLossHold);
  const days = rounded === 1 ? "1 day" : `${formatInteger(rounded)} days`;
  switch (tag) {
    case "#신중한_관망가":
      return "Completed the challenge without a single buy.";
    case "#버티기_수행자":
      return `No winning exits. You held losses for ${days} on average.`;
    case "#무패_스나이퍼":
      return "Every trade closed in profit — no losses at all.";
    case "#손실_존버주의":
      return "You took profits quickly and held losses much longer.";
    case "#칼손절_추세추종":
      return "You cut losses short and let winners run.";
    case "#밸런스_트레이더":
      return "Your profit and loss holding periods stayed balanced.";
    default:
      return sourceMessage;
  }
}

function deriveDispositionKo(tag: string, avgLossHold: number): string {
  const days = formatInteger(Math.round(avgLossHold));
  switch (tag) {
    case "#신중한_관망가":
      return "매수 없이 관망으로 완주했어요.";
    case "#버티기_수행자":
      return `익절 거래가 없었어요. 손절은 평균 ${days}일 버텼어요.`;
    case "#무패_스나이퍼":
      return "손절 없이 모든 거래를 수익으로 마쳤어요.";
    case "#손실_존버주의":
      return "수익은 빨리 챙기고, 손실은 오래 버티는 편이에요.";
    case "#칼손절_추세추종":
      return "손실은 짧게 끊고, 수익은 길게 가져가는 편이에요.";
    default:
      return "익절과 손절의 보유 호흡이 균형 잡혀 있어요.";
  }
}

const KNOWN_ERRORS: Record<string, MessageKey> = {
  "서버에 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요.": "error.network",
  "잠시 연결이 어려워요. 조금 뒤에 다시 시도해 주세요.": "error.server",
  "서버 응답을 읽지 못했어요. 잠시 뒤에 다시 시도해 주세요.": "error.badResponse",
  "새 봉을 불러오지 못했어요. 다시 연결할게요.": "error.poll",
  "잠시 연결이 어려워요. 다시 시도해 주세요.": "error.generic",
  "라운드를 찾지 못했어요. 새 라운드를 시작해 주세요.": "error.roundNotFound",
  "이미 끝난 라운드예요. 다음 라운드를 시작해 주세요.": "error.roundEnded",
  "지금은 그 요청을 할 수 없어요.": "error.roundState",
  "게임 세션이 만료됐어요. 새 챌린지를 시작해 주세요.": "error.sessionExpired",
  "피드백을 너무 자주 보내셨어요. 10분 뒤에 다시 보내주세요.": "error.feedbackRate",
  "메일을 보내지 못했어요. 잠시 뒤에 다시 시도해 주세요.": "error.feedbackFailed",
  "순위표를 불러오지 못했어요.": "error.leaderboard",
  "통계를 불러오지 못했어요.": "error.player",
  // 이전 언어로 저장된 상태에서도 같은 문구로 돌아오도록 영어 원문도 매핑한다.
  "Couldn't reach the server. Please try again in a moment.": "error.network",
  "We're having trouble connecting. Please try again shortly.": "error.server",
  "Couldn't read the server response. Please try again in a moment.": "error.badResponse",
  "Couldn't load the next bar. Reconnecting.": "error.poll",
  "We're having trouble connecting. Please try again.": "error.generic",
  "This round no longer exists. Please start a new round.": "error.roundNotFound",
  "This round already ended. Start the next one.": "error.roundEnded",
  "That action isn't available right now.": "error.roundState",
  "Your game session expired. Start a new challenge.": "error.sessionExpired",
  "You're sending feedback too often. Please try again in 10 minutes.": "error.feedbackRate",
  "Couldn't send your feedback. Please try again in a moment.": "error.feedbackFailed",
  "Couldn't load the leaderboard.": "error.leaderboard",
  "Couldn't load these stats.": "error.player",
  "디폴트 닉네임으로는 티어가 쌓이지 않아요. 다른 이름을 입력해 주세요.": "nickname.defaultUnavailable",
  "닉네임은 2자 이상 입력해 주세요.": "nickname.tooShort",
  "이미 사용 중인 닉네임이에요. 다른 이름을 입력해 주세요.": "nickname.taken",
  "이미 사용 중인 닉네임이에요. 다른 이름을 정하면 티어를 반영할 수 있어요.": "nickname.taken",
  "닉네임 또는 복구 코드가 맞지 않아요.": "nickname.recoverMismatch",
  "이 기기에는 이미 다른 닉네임이 연결돼 있어요. 먼저 그 닉네임을 정리해 주세요.": "nickname.deviceLinked",
  "디폴트 닉네임은 사용할 수 없어요. 다른 이름을 입력해 주세요.": "nickname.defaultNotAllowed",
};

/**
 * API·서버 오류 문구를 현재 언어로 바꾼다. 알려지지 않은 한국어 오류는
 * 영어 화면에서 일반 연결 오류로 대체해 한국어가 남지 않게 한다.
 */
export function localizeError(message: string | null | undefined): string | null {
  if (!message) return null;
  const key = KNOWN_ERRORS[message];
  if (key) return t(key);
  if (current === "en" && HANGUL.test(message)) return t("error.generic");
  return message;
}

const KNOWN_NOTE_KO = "이 기록은 업그레이드 이전 판이라 세부 지표가 없어요. 새 게임부터 채워져요.";

/** 서버 Level B 안내 문구를 현재 언어로 바꾼다. */
export function noteText(note: string | null | undefined): string | null {
  if (!note) return null;
  if (KNOWN_NOTE_KO === note) return t("error.note");
  if (current === "en" && HANGUL.test(note)) return t("error.note");
  return note;
}
