import { useCallback, useEffect, useState } from "react";
import type { Client, Dialogs, FormConfig } from "../types";

/** A question Git asked. Several can wait in line. */
interface Question {
  key: number;
  config: FormConfig;
  closing?: boolean;
}

/** Git or SSH needs a password, a passphrase or a yes. */
export function useQuestions(client: Client, loadDialogs: () => Promise<Dialogs>) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const openQuestion = useCallback((config: FormConfig) => loadDialogs().then(() => setQuestions((all) => [...all, { key: performance.now(), config }])), []);
  useEffect(
    () =>
      client.on?.("question", ({ key, text, signIn }) => {
        const answer = (value: string | null, user: string | null = null) => client.git("answer", { key, user, value });
        if (signIn) {
          const { place, user, fixed, refused } = signIn;
          const form: FormConfig<{ user: string; password: string }> = {
            title: `Sign in to ${place.replace(/^\w+:\/\/([^/]*).*$/, "$1")}`,
            text: (
              <p className="question">
                {refused ? "The server did not accept your sign-in. Check it and try again." : `Git needs your sign-in for ${place}`}
                {fixed && `\nUser name: ${user}`}
              </p>
            ),
            fields: [
              ...(fixed ? [] : [{ name: "user" as const, label: "User name", value: user ?? "", select: true }]),
              { name: "password", label: "Password or access token", type: "password" },
            ],
            confirm: "Sign in",
            validate: (values) => !values.password || (!fixed && !values.user.trim()),
            run: (values) => answer(values.password, fixed ? user : values.user.trim()),
            dismissed: () => void answer(null),
          };
          return void openQuestion(form);
        }
        const yes = /\(yes\/no/.test(text);
        const secret = /pass(word|phrase)|token|PIN/i.test(text);
        const question: FormConfig<{ value: string }> = {
          title: yes ? "Do you trust this server?" : secret ? "Sign in" : "Git needs an answer",
          text: <p className="question">{text.replace(/\s*\(yes\/no.*$/s, "").replace(/:\s*$/, "")}</p>,
          fields: yes ? [] : [{ name: "value", label: secret ? (/passphrase/i.test(text) ? "Passphrase" : "Password or access token") : "User name", type: secret ? "password" : "text" }],
          confirm: yes ? "Trust and continue" : "Continue",
          run: ({ value }) => answer(yes ? "yes" : value),
          dismissed: () => void answer(null),
        };
        openQuestion(question);
      }),
    [],
  );
  return {
    question: questions.at(0),
    asking: questions.some((q) => !q.closing),
    close: (key: number) => setQuestions((all) => all.map((q) => (q.key === key ? { ...q, closing: true } : q))),
    gone: (key: number) => setQuestions((all) => all.filter((q) => q.key !== key)),
  };
}
