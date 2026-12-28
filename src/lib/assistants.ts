// The AI assistants whose way to connect the page "Your Agent" describes, from their makers'
// help pages. A menu gets another name one day, so the page has steps that name none first,
// and says of these when they were read. Whoever reads a help page again changes READ_IN.
export const READ_IN = "December 2026";

export type Assistant = {
  name: string;
  maker: string;
  // Whether somebody connected it to ForteFamily.
  isTried: boolean;
  steps: string[];
  // To take it away again, in the assistant itself.
  remove: string;
  help: string;
};

export const ASSISTANTS: Assistant[] = [
  {
    name: "Claude",
    maker: "Anthropic",
    isTried: true,
    steps: [
      "Open claude.ai in a browser, then Customize, then Connectors.",
      "Choose Add, then “Add custom connector”. Paste the address and choose Continue. Give it the name ForteFamily and choose Add.",
      "Choose Connect, and sign in to ForteFamily.",
      "In a new conversation, choose the plus sign, then Connectors, and see that ForteFamily is on.",
    ],
    remove: "Under Connectors, open the menu with three dots beside ForteFamily and choose Remove.",
    help: "https://support.claude.com/en/articles/11175166",
  },
  {
    name: "ChatGPT",
    maker: "OpenAI",
    isTried: false,
    steps: [
      "Open chatgpt.com in a browser, then Plugins. Not every plan of ChatGPT lets you add your own.",
      "Choose the plus sign, then “Add custom MCP server”. Give it the name ForteFamily and paste the address.",
      "Agree to what it asks, choose “Create as a plugin”, install it, and sign in to ForteFamily.",
      "In a new conversation, type @ and choose ForteFamily.",
    ],
    remove: "Look for ForteFamily under Plugins. OpenAI's help page does not say which button removes it.",
    help: "https://help.openai.com/en/articles/12584461",
  },
  {
    name: "Gemini",
    maker: "Google",
    isTried: false,
    steps: [
      "Open gemini.google.com on a computer, then Settings, then Connected Apps. Google offers this in some countries and for some accounts only.",
      "Under Custom apps, choose “Add a custom app”. Paste the address and choose Next.",
      "Sign in to ForteFamily.",
      "In a new conversation, type @ and choose ForteFamily.",
    ],
    remove: "Under Connected Apps, open ForteFamily and choose “Remove app”.",
    help: "https://support.google.com/gemini/answer/17209137",
  },
];
