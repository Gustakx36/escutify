import { ApiError, type NameChoice } from "../api/client";
import type { useUi } from "../state/ui";

export async function withNameConflict<T>(
  action: (choice: NameChoice) => Promise<T>,
  askName: ReturnType<typeof useUi>["askName"],
): Promise<T | null> {
  let choice: NameChoice = {};
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await action(choice);
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== "name_exists") throw err;
      const taken = String(err.detail.name ?? "");
      const answer = await askName({
        title: `Você já tem “${taken}”`,
        initial: `${taken} 2`,
        confirmLabel: "Usar este nome",
        keepLabel: "Manter nome igual",
      });
      if (!answer) return null;
      choice = "keep" in answer ? { allowDuplicateName: true } : { name: answer.name };
    }
  }
  return null;
}
