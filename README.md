# eff1gy bytte

[![downloads](https://img.shields.io/github/downloads/graypfroot/eff1gy-bytte/total?label=downloads)](https://github.com/graypfroot/eff1gy-bytte/releases) [![latest downloads](https://img.shields.io/github/downloads/graypfroot/eff1gy-bytte/latest/total?label=latest%20release%20downloads)](https://github.com/graypfroot/eff1gy-bytte/releases/latest) [![release](https://img.shields.io/github/v/release/graypfroot/eff1gy-bytte?label=version)](https://github.com/graypfroot/eff1gy-bytte/releases/latest) [![release date](https://img.shields.io/github/release-date/graypfroot/eff1gy-bytte?label=released)](https://github.com/graypfroot/eff1gy-bytte/releases/latest) [![stars](https://img.shields.io/github/stars/graypfroot/eff1gy-bytte?style=flat)](https://github.com/graypfroot/eff1gy-bytte/stargazers) [![forks](https://img.shields.io/github/forks/graypfroot/eff1gy-bytte?style=flat)](https://github.com/graypfroot/eff1gy-bytte/forks) [![watchers](https://img.shields.io/github/watchers/graypfroot/eff1gy-bytte?style=flat)](https://github.com/graypfroot/eff1gy-bytte/watchers) [![issues](https://img.shields.io/github/issues/graypfroot/eff1gy-bytte)](https://github.com/graypfroot/eff1gy-bytte/issues) [![closed issues](https://img.shields.io/github/issues-closed/graypfroot/eff1gy-bytte)](https://github.com/graypfroot/eff1gy-bytte/issues?q=is%3Aclosed) [![last commit](https://img.shields.io/github/last-commit/graypfroot/eff1gy-bytte)](https://github.com/graypfroot/eff1gy-bytte/commits/main) [![commits](https://img.shields.io/github/commit-activity/m/graypfroot/eff1gy-bytte)](https://github.com/graypfroot/eff1gy-bytte/commits/main) [![license](https://img.shields.io/github/license/graypfroot/eff1gy-bytte)](https://github.com/graypfroot/eff1gy-bytte/blob/main/LICENSE) [![language](https://img.shields.io/github/languages/top/graypfroot/eff1gy-bytte)](https://github.com/graypfroot/eff1gy-bytte) [![repo size](https://img.shields.io/github/repo-size/graypfroot/eff1gy-bytte)](https://github.com/graypfroot/eff1gy-bytte)

*the trade.* (bytte is norwegian for trade)

this is for everyone who can't just hand a link cable to a friend anymore. emulators don't trade with each other, the old online trading is gone, and that leaves kadabra stuck as kadabra and half the dex locked behind the other version. bytte trades between any two saves, or between a save and your arca bank, and the games treat it like a real trade.

## download

| | |
|-|-|
| windows | [Bytte-Setup.exe](https://github.com/graypfroot/eff1gy-bytte/releases/latest/download/Bytte-Setup.exe) |
| mac (intel and apple silicon) | [Bytte-mac.dmg](https://github.com/graypfroot/eff1gy-bytte/releases/latest/download/Bytte-mac.dmg) |
| ubuntu, debian, mint, pop!_os | [Bytte-ubuntu.deb](https://github.com/graypfroot/eff1gy-bytte/releases/latest/download/Bytte-ubuntu.deb) |
| any other linux | [Bytte-linux.AppImage](https://github.com/graypfroot/eff1gy-bytte/releases/latest/download/Bytte-linux.AppImage) |

windows and linux update themselves, bytte shows a restart button when a new one's ready. mac just tells you there's a new version and links you here. to check right now, it's in about at the top. the mac app isn't signed by apple, so the first time, right-click it and pick open.

> **Not for competitive play.** Eff1gy does not approve of cheating in competitive games. Do not use genned pokemon in competitive play.

## what it does

- start with upload save file or use arca cloud, then pick one pokemon on each side and trade
- trade with a friend over the internet. one of you starts a trade and sends the six letter code, the other joins with it
- saves come from files, your emulators, or straight off your 3ds and switch through [eff1gy link](https://github.com/graypfroot/eff1gy/wiki/Eff1gy-Link)
- trade evolutions happen when they land. kadabra, machoke, graveler, haunter, the held item ones (metal coat, king's rock, dragon scale and the rest), and karrablast and shelmet when they're traded for each other. an everstone stops it, and legends: arceus doesn't evolve anything by trade
- from gen 6 on, the pokemon gets the new trainer as its handler, and goes back to its original trainer when it's traded home
- any direction across generations works, through eff1gy's own transfer code. it tells you what gets left behind (moves, items) before you trade
- every trade gets run through eff1gy's legality checker, a legal pokemon stays legal

## it won't lose your pokemon

- both saves get written or neither does. if the second one won't take it, the first goes back how it was
- if bytte gets cut off halfway (crash, power out), it finishes the trade or puts it back the next time it starts
- every save gets backed up before it's written
- a save that changed since bytte opened it (the game saved, the emulator's still open) never gets written over

## arca cloud

type your [arca](https://github.com/graypfroot/eff1gy-arca) number and your bank becomes the other side of the trade. the bank's pokemon lands in your game like any trade, yours goes into the bank, and arca on your pc picks up the change from the cloud. if the bank changed somewhere else in the meantime, the trade gets undone instead of overwriting it.

every trade with the bank sends a receipt along, a random id the server writes down in the same step it saves the bank. if the connection drops right when the bank goes up, bytte asks the server about the receipt instead of guessing, so it knows for sure whether to keep the trade or put your save back, even if your other pc moved those pokemon around in the meantime. on an older server without receipts, a trade bytte can't be sure about gets set aside with both versions of your save, and it tells you to check.

## trading with a friend

open your save, then hit trade with a friend on the empty side. one of you starts a trade and gets a code, the other types it in. you each pick a pokemon and see exactly what the other one's putting up (level, trainer, moves, item, ball) before anything happens.

- nothing moves until you both say yes. if either of you changes your pick, both yeses get wiped and you look again
- the swap happens on the server all at once, so either you both get the other one's pokemon or neither of you does
- the server only takes real pokemon, checked with eff1gy's code the same way arca's cloud checks banks
- rooms only live in the server's memory. they're gone 15 minutes after nobody's touching them, or right after you both have your pokemon. nothing gets saved except the day's count of trades going up by one, and there's no account
- if bytte gets cut off after you both said yes, it writes your friend's pokemon in the next time it starts

## the other apps

- [eff1gy](https://github.com/graypfroot/eff1gy) is the save editor all of this is built on
- [eff1gy arca](https://github.com/graypfroot/eff1gy-arca) is the bank. bytte trades with it through the cloud
- [eff1gy samle](https://github.com/graypfroot/eff1gy-samle) shows your whole living dex across every save, and which ones you still need to trade for

## running it

```
git clone --recursive https://github.com/graypfroot/eff1gy-bytte
cd eff1gy-bytte
npm install
npm run dev
```

that opens it in the browser. for the desktop app, leave that running and run `npm run app:dev` next to it.

the save code comes straight from eff1gy (it's a submodule), so all three read saves the exact same way.

## credits

the guy with the briefcase on bytte's icon is from bob's burgers, © fox. fan project, nothing here is for sale.

gpl-3.0, same as eff1gy.
