import { Action, ActionPanel, Icon, Keyboard, List, openExtensionPreferences } from "@raycast/api";
import { ReactNode } from "react";
import { errorText } from "../lib/cli";
import { EngineNotFoundError } from "../lib/engine";

const INSTALL_GUIDE = "https://github.com/yosofbadr/motif#install";

/** What a view shows instead of items: what went wrong, or what to do next. */
export function EmptyState({
  as: View,
  error,
  onRetry,
  title,
  description,
  icon = Icon.MagnifyingGlass,
  children,
}: {
  /** The view's own kind of empty view: `Grid.EmptyView` or `List.EmptyView`. */
  as: typeof List.EmptyView;
  error?: Error;
  onRetry: () => void;
  title: string;
  description: string;
  icon?: Icon;
  /** Actions for the next step. */
  children?: ReactNode;
}) {
  const retry = (
    <Action
      title="Try Again"
      icon={Icon.ArrowClockwise}
      shortcut={Keyboard.Shortcut.Common.Refresh}
      onAction={onRetry}
    />
  );
  if (!error) {
    return (
      <View
        icon={icon}
        title={title}
        description={description}
        actions={
          <ActionPanel>
            {children}
            {retry}
          </ActionPanel>
        }
      />
    );
  }

  const missing = error instanceof EngineNotFoundError;
  return (
    <View
      icon={missing ? Icon.Download : Icon.Warning}
      title={missing ? "Motif Is Not Set Up" : "Motif Could Not Answer"}
      description={
        missing
          ? `${error.message} Follow the install guide, or set Motif Command in the extension's preferences.`
          : errorText(error)
      }
      actions={
        <ActionPanel>
          {missing && <Action.OpenInBrowser title="Open Install Guide" url={INSTALL_GUIDE} />}
          {retry}
          <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
        </ActionPanel>
      }
    />
  );
}
