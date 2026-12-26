/** The terms and privacy notice. The app, the website and LICENSE are all made from this file. */
export const LEGAL_VERSION = "2026-12-16";
export const OWNER = "dikshant-exe";
export const CONTACT_URL = "https://github.com/dikshant-exe/dohoro/issues";

export interface Section {
  title: string;
  text: string[];
}

export const TERMS: Section[] = [
  {
    title: "The licence",
    text: [
      `Dohoro is free software published by ${OWNER}. You may download, install and use it, and read its source code. All other rights are reserved: do not sell it or publish your own copy as your own.`,
      "By using Dohoro you agree to these terms. If you do not agree, do not use it.",
    ],
  },
  {
    title: "No warranty",
    text: [
      "Dohoro is provided “as is” and “as available”, without warranty of any kind, express or implied, including fitness for a particular purpose, accuracy and non-infringement. It can make mistakes: a website can change, a step can click the wrong thing, an email can fail or be delivered twice by a mail server.",
      "Check what it is about to do, try one record before running a list, and keep your own copies of anything important.",
    ],
  },
  {
    title: "Limit of liability",
    text: [
      "As far as the law allows, the author and contributors are not liable for any loss or damage from using or not being able to use Dohoro. This includes lost data, money, profit or business, suspended or closed accounts, messages sent to the wrong person, and claims made against you by others.",
      "Nothing in these terms removes a right or liability that the law does not allow to be removed.",
    ],
  },
  {
    title: "Your responsibilities",
    text: [
      "Only automate accounts and websites you are allowed to use. Many websites forbid automation in their own terms. Read them first.",
      "Do not use Dohoro to get around a login, captcha, rate limit or other protection, to collect other people’s personal data without a lawful reason, to send spam or misleading messages, to harass anyone, or for anything illegal.",
      "Email only people who expect to hear from you, say who you are, and stop when they ask. Privacy and anti-spam laws where you and your recipients live apply to you, as the sender.",
      "You decide what to approve and you are responsible for what is then saved or sent.",
      "If someone makes a claim against the author because of how you used Dohoro, you agree to cover the reasonable costs, as far as the law allows.",
    ],
  },
  {
    title: "Other companies",
    text: [
      "Dohoro is an independent project. It is not affiliated with or endorsed by Google, Microsoft, Apple, Yahoo, GitHub or any website you use it on, nor by any other product or company with a similar name. Their names and trademarks belong to them.",
      "Email and AI services you connect are your own accounts, under their terms and prices.",
    ],
  },
  {
    title: "Changes and law",
    text: [
      "These terms may change with new versions; the app asks you to agree again when they do. These terms are governed by the laws of Nepal, unless the law where you live gives you protections that cannot be waived.",
      `Questions or complaints: open an issue at ${CONTACT_URL}. Do not put private information there.`,
    ],
  },
];

export const PRIVACY: Section[] = [
  {
    title: "The short version",
    text: ["Dohoro runs on your computer. The author receives none of your data. There is no Dohoro account, analytics, advertising or tracking."],
  },
  {
    title: "What is stored on your computer",
    text: [
      "Your recorded workflows (including example values you typed while teaching), run history and page details kept to explain errors, lists and files you add, emails you prepare, and the Dohoro browser’s website sign-ins.",
      "Your email password and AI key are kept in a settings file that only your computer account is meant to read. In the desktop app they are also encrypted, with a key held by your operating system (Windows, macOS Keychain or Linux Secret Service). If your computer has no secure store, or you run Dohoro from the code, they are not encrypted, and Settings says so. Website sign-ins are kept by the Dohoro browser in its own profile folder. In the desktop app, with a secure store available, that folder is encrypted into one file whenever the browser is closed, but its files are readable while the browser is open or if Dohoro stops unexpectedly, until the next start. Without a secure store they are not encrypted, so protect your computer account. Password fields are not recorded while teaching.",
      "Delete runs and workflows in the app, sign out of all websites in Settings, or use “Erase my data” in Settings to remove everything.",
    ],
  },
  {
    title: "What leaves your computer, and only when you ask",
    text: [
      "Websites you teach or run receive what you would send them yourself.",
      "Email goes through the mail server you set up.",
      "AI help is optional. It sends your AI service the step names, field names, column names or the goal you typed. It does not send your list or your files. Step names can contain text from a web page, so check them if the page was private.",
      "The download page and source code are hosted by GitHub, which records visits under its own privacy statement.",
    ],
  },
  {
    title: "Other people’s data",
    text: [
      "If your lists or workflows contain other people’s information, you decide why and how it is used, so you are the one responsible for it under privacy law (in Nepal, for example, the Individual Privacy Act, 2075).",
    ],
  },
];
