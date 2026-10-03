import { Toast, showToast } from "@raycast/api";
import { errorText } from "./cli";

/** What to say when the work is done. Nothing when the result speaks for itself: the toast then goes away. */
type Outcome = { title: string; message?: string } | void;

/** Run `work` behind a toast that shows progress, then the outcome or the error. */
export async function withToast(doing: string, failed: string, work: () => Promise<Outcome>): Promise<void> {
  const toast = await showToast({ style: Toast.Style.Animated, title: doing });
  try {
    const outcome = await work();
    if (!outcome) return await toast.hide();
    toast.style = Toast.Style.Success;
    toast.title = outcome.title;
    toast.message = outcome.message;
  } catch (error) {
    toast.style = Toast.Style.Failure;
    toast.title = failed;
    toast.message = errorText(error);
  }
}
