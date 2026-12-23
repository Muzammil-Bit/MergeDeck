import { createContext, useContext } from "react";

/** The element ID of the setting that was picked in the search. */
export const Target = createContext<string | null>(null);

/** An extra class for the row of the picked setting. */
export const useTarget = (id: string) => (useContext(Target) === id ? " target" : "");
