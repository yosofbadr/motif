/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** Motif Command - Path to the motif command. Leave empty to find it automatically. */
  "motifPath"?: string,
  /** Data Directory - Where motif keeps its index, the same as its --home option. Leave empty for the default. */
  "dataDirectory"?: string
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `search-components` command */
  export type SearchComponents = ExtensionPreferences & {}
  /** Preferences accessible in the `open-motif` command */
  export type OpenMotif = ExtensionPreferences & {}
  /** Preferences accessible in the `shortlists` command */
  export type Shortlists = ExtensionPreferences & {}
  /** Preferences accessible in the `agent-picks` command */
  export type AgentPicks = ExtensionPreferences & {}
  /** Preferences accessible in the `add-library` command */
  export type AddLibrary = ExtensionPreferences & {}
  /** Preferences accessible in the `waiting-shortlists` command */
  export type WaitingShortlists = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `search-components` command */
  export type SearchComponents = {
  /** 3d tilt card */
  "query": string
}
  /** Arguments passed to the `open-motif` command */
  export type OpenMotif = {}
  /** Arguments passed to the `shortlists` command */
  export type Shortlists = {
  /** Shortlist # */
  "id": string
}
  /** Arguments passed to the `agent-picks` command */
  export type AgentPicks = {}
  /** Arguments passed to the `add-library` command */
  export type AddLibrary = {}
  /** Arguments passed to the `waiting-shortlists` command */
  export type WaitingShortlists = {}
}

