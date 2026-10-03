import { Action, ActionPanel, Icon, Keyboard, List } from "@raycast/api";
import { ComponentActions } from "./components/ComponentActions";
import { EmptyState } from "./components/EmptyState";
import { ShortlistSection } from "./components/ShortlistActions";
import { ShortlistView } from "./components/ShortlistView";
import { useMotif } from "./lib/cli";
import { imageMarkdown } from "./lib/images";
import { licenceSummary } from "./lib/licence";
import { plain } from "./lib/prompt";
import { LIST_AGENT_PICKS, authorOf, pickedItem, statusTag, titleOf } from "./lib/shortlists";
import { Shortlist, cardFromItem } from "./lib/types";

export default function AgentPicks() {
  const { data, isLoading, error, revalidate } = useMotif<Shortlist[]>(LIST_AGENT_PICKS);
  const picks = error ? [] : (data ?? []);

  return (
    <List isLoading={isLoading} isShowingDetail={picks.length > 0} searchBarPlaceholder="Filter by component or task">
      {!isLoading && picks.length === 0 && (
        <EmptyState
          as={List.EmptyView}
          error={error}
          onRetry={revalidate}
          icon={Icon.Stars}
          title="No Agent Picks Yet"
          description="When your coding agent chooses a component by itself, its choice and the alternatives appear here."
        />
      )}
      {picks.map((pick) => (
        <Row key={pick.id} pick={pick} onChange={revalidate} />
      ))}
    </List>
  );
}

function Row({ pick, onChange }: { pick: Shortlist; onChange: () => void }) {
  const choice = pickedItem(pick);
  const changedByYou = pick.decidedBy === "user";
  const review = (
    <Action.Push
      title="Review Alternatives"
      icon={Icon.AppWindowGrid3x3}
      shortcut={Keyboard.Shortcut.Common.Edit}
      target={<ShortlistView id={pick.id} loaded={pick} onChange={onChange} />}
    />
  );
  const shortlistSection = <ShortlistSection shortlist={pick} onRefresh={onChange} onRemoved={onChange} />;

  return (
    <List.Item
      icon={changedByYou ? Icon.Person : Icon.Stars}
      title={choice?.name ?? titleOf(pick)}
      keywords={[String(pick.id), pick.task ?? "", pick.agent ?? "", ...pick.items.map((item) => item.name)]}
      accessories={[
        ...(changedByYou ? [{ tag: statusTag(pick) }] : []),
        { date: new Date(pick.createdAt), tooltip: "Chosen" },
      ]}
      detail={<List.Item.Detail markdown={pickMarkdown(pick)} />}
      actions={
        choice ? (
          <ComponentActions card={cardFromItem(choice)}>
            <ActionPanel.Section>{review}</ActionPanel.Section>
            {shortlistSection}
          </ComponentActions>
        ) : (
          <ActionPanel title={titleOf(pick)}>
            {review}
            {shortlistSection}
          </ActionPanel>
        )
      }
    />
  );
}

function pickMarkdown(pick: Shortlist): string {
  const choice = pickedItem(pick);
  const others = pick.items.filter((item) => item !== choice);
  return [
    choice && imageMarkdown(choice.preview ?? choice.poster, { width: 360, height: 200 }),
    choice && `### ${plain(choice.name)}, ${choice.library}`,
    pick.task && `**Task:** ${pick.task}`,
    choice?.reason && `**Why:** ${choice.reason}`,
    pick.decidedBy === "user"
      ? `**You changed this pick.**${pick.note ? ` Your note: ${pick.note}` : ""}`
      : `Chosen by ${authorOf(pick)}.`,
    choice && `${licenceSummary(choice)}.`,
    others.length > 0 && "**Alternatives it passed over**",
    others
      .map((item) => `${item.position}. ${item.name} (${item.library})${item.reason ? `: ${item.reason}` : ""}`)
      .join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}
