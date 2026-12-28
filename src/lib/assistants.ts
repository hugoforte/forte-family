// The AI assistants whose way to connect the page "Your Agent" describes, from their makers'
// help pages. A menu gets another name one day, so the page has steps that name none first,
// and says of these when they were read. Whoever reads a help page again changes READ_IN.
export const READ_IN = "December 2026";

export type Assistant = {
  name: string;
  maker: string;
  // Whether somebody connected it to ForteFamily.
  isTried: boolean;
  // Who can add a connection of their own there, by its plan, country or account.
  needs: string;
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
    needs: "Every plan of Claude can do this, the free one with one connector of your own. In a Team or Enterprise plan an Owner has to add it.",
    steps: [
      "Open claude.ai in a browser, then Customize, then Connectors.",
      "Choose Add, then “Add custom connector”. Paste the address and choose Continue. Give it the name ForteFamily, leave the rest as it is, and choose Add.",
      "Choose Connect, and sign in to ForteFamily.",
      "In a new conversation, choose the plus sign, then Connectors, and see that ForteFamily is on.",
    ],
    remove: "Under Connectors, choose ForteFamily, open the menu with three dots and choose Remove.",
    help: "https://support.claude.com/en/articles/11175166",
  },
  {
    name: "ChatGPT",
    maker: "OpenAI",
    isTried: false,
    needs: "OpenAI's help page names only the plans Business, Enterprise and Edu for this. With another plan you may not find it.",
    steps: [
      "Open chatgpt.com in a browser, then Plugins.",
      "Choose the plus sign, then “Add custom MCP server”. Give it the name ForteFamily and paste the address.",
      "Agree to what it asks, choose “Create as a plugin”, install it, and sign in to ForteFamily.",
      "In a new conversation, type @ and choose ForteFamily. Do that again for each message that needs ForteFamily.",
    ],
    remove: "Look for ForteFamily under Plugins. OpenAI's help page does not say which button removes it.",
    help: "https://help.openai.com/en/articles/12584461",
  },
  {
    name: "Gemini",
    maker: "Google",
    isTried: false,
    needs: "Google offers this only in the US and in English, from 18 years on, with a personal account and with History on.",
    steps: [
      "Open gemini.google.com on a computer, then Settings, then Connected Apps. If it is not there, choose Personal Intelligence first.",
      "Under Custom apps, choose “Add a custom app”. Paste the address and choose Next.",
      "Sign in to ForteFamily.",
      "In a new conversation, type @ and choose ForteFamily.",
    ],
    remove: "Under Connected Apps, choose “More details” beside ForteFamily, then “Remove app”.",
    help: "https://support.google.com/gemini/answer/17209137",
  },
];
