# Motif for Raycast

Needs the [`motif` command](../README.md#install). With the Mac app installed, components and shortlists open there. Without it, they open in the browser gallery.

| Command            | What it does                                                               |
| ------------------ | -------------------------------------------------------------------------- |
| Search Components  | Find a component in any library you have added.                            |
| Shortlists         | Compare the options your agent proposed, then pick one or reject them all. |
| Recent Agent Picks | See what your agent chose by itself, and what it passed over.              |
| Add Library        | Add a popular library, or any repository, registry or folder.              |
| Open Motif         | Open the app.                                                              |
| Waiting Shortlists | Show in the menu bar how many proposals wait for you. Off by default.      |

## Shortcuts

| Search Components     |     |
| --------------------- | --- |
| Copy source           | ⌘⇧C |
| Copy prompt for agent | ⌘⇧A |
| Add to favourites     | ⌘⇧F |
| Paste source          | ⌘⇧V |
| Open demo             | ⌘D  |

The rest are in the action menu (⌘K).

## Develop

```sh
npm install
npm run dev
npm test && npm run lint
```
