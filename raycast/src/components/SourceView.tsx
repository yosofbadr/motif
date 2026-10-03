import { Detail } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { errorText, motif, shownByView } from "../lib/cli";
import { codeBlock, plain, sourceFiles } from "../lib/prompt";
import type { Card, SourceResponse } from "../lib/types";
import { ComponentActions } from "./ComponentActions";

/** The component's primary source files as code blocks. */
export function SourceView({ card, onChange }: { card: Card; onChange?: () => void }) {
  // Not cached between launches: sources are large and quick to read again.
  const { data, isLoading, error } = usePromise((id: string) => motif<SourceResponse>(["source", id]), [card.id], {
    onError: shownByView,
  });

  return (
    <Detail
      isLoading={isLoading}
      navigationTitle={`${card.name} Source`}
      markdown={error ? `**Could not read the source.** ${errorText(error)}` : data && sourceMarkdown(card, data)}
      actions={<ComponentActions card={card} within="source" source={data} onChange={onChange} />}
    />
  );
}

function sourceMarkdown(card: Card, source: SourceResponse): string {
  const truncated = source.files.some((file) => file.truncated);
  return [
    `# ${plain(card.name)}`,
    `> ${source.licenseGuidance}`,
    ...(truncated ? ["_Some files are cut short. Open Upstream (⌘O) shows them in full._"] : []),
    ...sourceFiles(source).map((file) => `### ${file.label}\n\n${codeBlock(file.content, file.language)}`),
  ].join("\n\n");
}
