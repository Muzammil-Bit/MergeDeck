// Which system draws the window and names things like the Finder.
export const mac = navigator.platform.startsWith("Mac");
export const windows = navigator.platform.startsWith("Win");
export const trash = windows ? "Recycle Bin" : "Trash";
