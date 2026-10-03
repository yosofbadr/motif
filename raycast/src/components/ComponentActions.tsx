import { Action, ActionPanel, Clipboard, Icon, Keyboard, closeMainWindow } from "@raycast/api";
import { ReactNode } from "react";
import { motif } from "../lib/cli";
import { licenceSummary } from "../lib/licence";
import { openMotif, useMotifApp } from "../lib/motif-app";
import { agentPrompt, sourceFiles, sourceText } from "../lib/prompt";
import { withToast } from "../lib/toast";
import type { Card, SourceResponse } from "../lib/types";
import { ComponentDetail } from "./ComponentDetail";
import { SourceView } from "./SourceView";

interface Props {
  card: Card;
  /** The view these actions belong to, which then does not offer to open itself. */
  within?: "details" | "source";
  /** The item has a `quickLook` path, so ⌘Y can play its clip. */
  quickLook?: boolean;
  /** The component's source, when the view has already read it. */
  source?: SourceResponse;
  /** Called after the component changed, for example after starring it. */
  onChange?: () => void;
  /** Sections before the shared ones. Their first action is the one Enter runs. */
  before?: ReactNode;
  /** Sections after the shared ones. */
  children?: ReactNode;
}

/** The actions every component has, in the same order in every view. */
export function ComponentActions({ card, within, quickLook = false, source, onChange, before, children }: Props) {
  const inApp = useMotifApp();
  const readSource = async () => source ?? motif<SourceResponse>(["source", card.id]);

  return (
    <ActionPanel title={card.name}>
      {before}
      {card.available && (
        <>
          <ActionPanel.Section>
            <Action
              title={inApp ? "Open in Motif" : "Open in Gallery"}
              icon={Icon.AppWindow}
              shortcut={{ modifiers: ["cmd"], key: "g" }}
              onAction={() => openMotif(card.id)}
            />
            {within !== "details" && (
              <Action.Push
                title="Show Details"
                icon={Icon.Sidebar}
                target={<ComponentDetail card={card} onChange={onChange} />}
              />
            )}
            {quickLook && card.preview && (
              <Action.ToggleQuickLook
                title="Play Clip"
                icon={Icon.Play}
                shortcut={Keyboard.Shortcut.Common.ToggleQuickLook}
              />
            )}
            <Action
              title={card.favourite ? "Remove from Favourites" : "Add to Favourites"}
              icon={card.favourite ? Icon.StarDisabled : Icon.Star}
              shortcut={{ modifiers: ["cmd", "shift"], key: "f" }}
              onAction={() => setFavourite(card, !card.favourite, onChange)}
            />
          </ActionPanel.Section>
          <ActionPanel.Section title="Source Code">
            <Action
              title="Copy Source Code"
              icon={Icon.CopyClipboard}
              shortcut={Keyboard.Shortcut.Common.Copy}
              onAction={() => copySource(card, readSource)}
            />
            <Action
              title="Paste Source Code"
              icon={Icon.Clipboard}
              shortcut={{ modifiers: ["cmd", "shift"], key: "v" }}
              onAction={() => pasteSource(card, readSource)}
            />
            {within !== "source" && (
              <Action.Push
                title="View Source Code"
                icon={Icon.Code}
                // The rule's list is out of date: in @raycast/api, Duplicate is ⌘D.
                // eslint-disable-next-line @raycast/prefer-common-shortcut
                shortcut={{ modifiers: ["cmd", "shift"], key: "s" }}
                target={<SourceView card={card} onChange={onChange} />}
              />
            )}
          </ActionPanel.Section>
          <ActionPanel.Section title="Coding Agent">
            <Action.CopyToClipboard
              title="Copy Prompt for Agent"
              icon={Icon.Stars}
              content={agentPrompt(card)}
              shortcut={{ modifiers: ["cmd", "shift"], key: "a" }}
            />
            <Action
              title="Copy Prompt with Source"
              icon={Icon.Document}
              shortcut={{ modifiers: ["cmd", "opt"], key: "a" }}
              onAction={() => copyPrompt(card, readSource)}
            />
          </ActionPanel.Section>
        </>
      )}
      <ActionPanel.Section title="Links">
        {card.demoUrl && (
          <Action.OpenInBrowser title="Open Demo" url={card.demoUrl} shortcut={{ modifiers: ["cmd"], key: "d" }} />
        )}
        {card.upstreamUrl && (
          <>
            <Action.OpenInBrowser
              title="Open Upstream"
              icon={Icon.CodeBlock}
              url={card.upstreamUrl}
              shortcut={Keyboard.Shortcut.Common.Open}
            />
            <Action.CopyToClipboard
              title="Copy Upstream Link"
              icon={Icon.Link}
              content={card.upstreamUrl}
              shortcut={{ modifiers: ["cmd", "shift"], key: "l" }}
            />
            <Action.CopyToClipboard
              title="Copy Markdown Link"
              icon={Icon.Link}
              content={`[${card.name} (${card.library})](${card.upstreamUrl})`}
              shortcut={{ modifiers: ["cmd", "opt"], key: "l" }}
            />
          </>
        )}
        <Action.CopyToClipboard
          title="Copy Component ID"
          content={card.id}
          shortcut={Keyboard.Shortcut.Common.CopyName}
        />
      </ActionPanel.Section>
      {children}
    </ActionPanel>
  );
}

type ReadSource = () => Promise<SourceResponse>;

const READ_FAILED = "Could not read the source";

function copySource(card: Card, read: ReadSource) {
  return withToast(`Reading ${card.name}`, READ_FAILED, async () => {
    const source = await read();
    await Clipboard.copy(sourceText(source));
    const files = sourceFiles(source);
    return {
      title: `Copied ${files.length === 1 ? files[0].label : `${files.length} files`}`,
      message: licenceSummary(card),
    };
  });
}

function pasteSource(card: Card, read: ReadSource) {
  return withToast(`Reading ${card.name}`, READ_FAILED, async () => {
    const text = sourceText(await read());
    await closeMainWindow();
    await Clipboard.paste(text);
  });
}

function copyPrompt(card: Card, read: ReadSource) {
  return withToast(`Reading ${card.name}`, READ_FAILED, async () => {
    await Clipboard.copy(agentPrompt(card, await read()));
    return { title: "Copied prompt with source", message: licenceSummary(card) };
  });
}

function setFavourite(card: Card, favourite: boolean, onChange?: () => void) {
  const change = favourite ? `Adding ${card.name} to favourites` : `Removing ${card.name} from favourites`;
  return withToast(change, "Could not update favourites", async () => {
    await motif(["fav", favourite ? "add" : "remove", card.id]);
    onChange?.();
    return { title: favourite ? `Added ${card.name} to favourites` : `Removed ${card.name} from favourites` };
  });
}
