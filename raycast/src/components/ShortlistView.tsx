import { ActionPanel, Color, Grid, Icon, useNavigation } from "@raycast/api";
import { useState } from "react";
import { useCategories, useMotif } from "../lib/cli";
import { dyeFor } from "../lib/pattern";
import { authorOf, statusTag, titleOf } from "../lib/shortlists";
import { licenceAccessory, tile } from "../lib/tile";
import { Shortlist, cardFromItem, sourceIdOf } from "../lib/types";
import { ComponentActions } from "./ComponentActions";
import { EmptyState } from "./EmptyState";
import { PickAction, PickWithNoteAction, RejectAction, ShortlistSection } from "./ShortlistActions";

interface Props {
  id: number;
  /** The shortlist, when the view that opens this one has it already. */
  loaded?: Shortlist;
  onChange?: () => void;
}

/** A shortlist's options side by side. The selected one plays, and its reason is spelled out above the tiles. */
export function ShortlistView({ id, loaded, onChange }: Props) {
  const { pop } = useNavigation();
  const [selected, setSelected] = useState<string | null>(null);
  const [decided, setDecided] = useState<Shortlist>();
  const fetched = useMotif<Shortlist>(["shortlist", "show", String(id)], { execute: !loaded });
  const shortlist = decided ?? fetched.data ?? loaded;

  // Only the pattern needs a dye, so libraries are read only when an option has no picture.
  const needsPattern = shortlist?.items.some((item) => item.available && !item.poster) ?? false;
  const libraries = useCategories({ execute: needsPattern }).data?.sources;

  const onDecided = (next: Shortlist) => {
    setDecided(next);
    onChange?.();
  };
  const refresh = () => {
    setDecided(undefined);
    fetched.revalidate();
  };

  if (!shortlist || fetched.error) {
    return (
      <Grid isLoading={fetched.isLoading} navigationTitle={`Shortlist #${id}`}>
        {!fetched.isLoading && (
          <EmptyState
            as={Grid.EmptyView}
            error={fetched.error}
            onRetry={refresh}
            title={`No Shortlist #${id}`}
            description="Open Shortlists to see the ones you have."
          />
        )}
      </Grid>
    );
  }

  const current = shortlist.items.find((item) => item.componentId === selected) ?? shortlist.items[0];

  return (
    <Grid
      // Two options get larger tiles.
      columns={shortlist.items.length === 2 ? 2 : 3}
      aspectRatio="16/9"
      fit={Grid.Fit.Fill}
      isLoading={fetched.isLoading}
      onSelectionChange={setSelected}
      navigationTitle={`#${shortlist.id} ${titleOf(shortlist)}`}
      searchBarPlaceholder={titleOf(shortlist)}
    >
      <Grid.Section
        title={current && `${current.position}. ${current.reason ?? current.description ?? current.name}`}
        subtitle={[statusTag(shortlist).value, authorOf(shortlist), shortlist.note].filter(Boolean).join(" · ")}
      >
        {shortlist.items.map((item) => {
          const card = cardFromItem(item);
          const sourceId = sourceIdOf(card.id);
          const dye = dyeFor(sourceId, libraries?.find((library) => library.id === sourceId)?.dye);
          const isPicked = item.componentId === shortlist.pickedComponentId;
          return (
            <Grid.Item
              key={card.id}
              id={card.id}
              content={tile(card, dye, card.id === selected)}
              title={`${item.position}. ${item.name}`}
              subtitle={item.reason ?? item.library}
              keywords={[item.library, card.id]}
              quickLook={item.preview ? { path: item.preview, name: item.name } : undefined}
              accessory={isPicked ? pickedAccessory(shortlist) : licenceAccessory(card)}
              actions={
                <ComponentActions
                  card={card}
                  quickLook
                  before={
                    <ActionPanel.Section>
                      {!isPicked && <PickAction shortlist={shortlist} item={item} onDecided={onDecided} />}
                      <PickWithNoteAction shortlist={shortlist} item={item} onDecided={onDecided} />
                      {shortlist.status !== "rejected" && <RejectAction shortlist={shortlist} onDecided={onDecided} />}
                    </ActionPanel.Section>
                  }
                >
                  <ShortlistSection
                    shortlist={shortlist}
                    onRefresh={refresh}
                    onRemoved={() => {
                      onChange?.();
                      pop();
                    }}
                  />
                </ComponentActions>
              }
            />
          );
        })}
      </Grid.Section>
    </Grid>
  );
}

const pickedAccessory = ({ decidedBy }: Shortlist) => ({
  icon: { source: Icon.CheckCircle, tintColor: Color.Green },
  tooltip: decidedBy === "agent" ? "The agent chose this" : "You picked this",
});
