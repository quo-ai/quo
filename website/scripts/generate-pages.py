#!/usr/bin/env python3
"""Generates the website's document pages (privacy, terms, refunds, pricing,
support, brand, delete account, models, changelog, 404) in website/.

Header, footer and the icon sprite are taken from website/index.html so every
page stays in sync with the home page. Edit the content below, then run:

    python3 website/scripts/generate-pages.py

Keep the privacy policy in step with the app: if a dependency starts sending
data off the device (analytics events, a new SDK, a network feature), this
policy and the Play Data safety / App Store privacy answers must change too.
"""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # data_pages.py, beside this script
from data_pages import changelog_page, models_page  # noqa: E402
from model_pages import model_pages  # noqa: E402
from markdown_pages import markdown_page  # noqa: E402
from structured_data import questions  # noqa: E402
from platform_pages import platform_links, platform_pages  # noqa: E402
from feature_pages import feature_links, feature_pages  # noqa: E402
from site_files import write_llms, write_sitemap  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent  # website/
SITE = 'https://quo.computer'
EMAIL = 'hello@quo.computer'
COMPANY = 'Astra Labs Ltd'
COMPANY_DETAILS = ('a company registered in England and Wales (company number 16558481), '
                   'registered office 82 James Carter Road, Mildenhall, IP28 7DE, United Kingdom')
UPDATED = '3 November 2026'
# The privacy policy's own date: it changes with what the apps send, so it can move on without the other pages.
PRIVACY_UPDATED = '22 December 2026'

home = (ROOT / 'index.html').read_text()
SYMBOL = re.search(r'<svg width="0".*?</svg>', home, re.S).group(0)
HEADER = re.search(r'<header class="site-header">.*?</header>', home, re.S).group(0)
FOOTER = re.search(r'<footer class="site-footer">.*?</footer>', home, re.S).group(0)
MAIL = f'<a href="mailto:{EMAIL}">{EMAIL}</a>'
# The pricing page is the home page's pricing section, so the two always match.
PRICING = re.search(r'<section id="pricing" class="sec">.*?</section>', home, re.S).group(0).replace('<h2>', '<h1>', 1).replace('</h2>', '</h1>', 1)


def markdown_link(path):
    """Tells programs where the page's Markdown copy is (markdown_pages.py). Every page has one but the 404."""
    return f'\n<link rel="alternate" type="text/markdown" href="{SITE}{path}index.md">' if path.endswith('/') else ''


def page(title, desc, body, path, main='doc'):
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{title}</title>
<meta name="description" content="{desc}">
<meta name="theme-color" content="#f9fafd" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0d0f16" media="(prefers-color-scheme: dark)">
<link rel="canonical" href="{SITE}{path}">{markdown_link(path)}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Quo">
<meta property="og:url" content="{SITE}{path}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:image" content="{SITE}/assets/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/assets/favicon.png">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/AtkinsonHyperlegibleNext.ttf" as="font" type="font/ttf" crossorigin>
<script src="/assets/appearance.js"></script>
<link rel="stylesheet" href="/assets/tokens.css">
<link rel="stylesheet" href="/assets/base.css">
<link rel="stylesheet" href="/assets/site.css">
<script src="/assets/site.js" defer></script>
</head>
<body>
{SYMBOL}
<a class="skip" href="#main">Skip to content</a>
{HEADER}
<main id="main" class="{main}">
{body}
</main>
{FOOTER}
</body>
</html>
'''


privacy = f'''<h1>Privacy Policy</h1>
<p class="meta">Last updated {PRIVACY_UPDATED}. Applies to the Quo apps (phone, web and desktop) and this website.</p>
<div class="summary"><p><strong>In short:</strong> Quo runs its AI on your device. Your conversations, files, photos, voice and memories are processed and stored only on your device and are never sent to us or anyone else, unless you choose the optional cloud model in Quo Web or the desktop app; those messages, and any files or photos you attach to them, are sent to the model’s provider to answer, and nobody keeps them. If you choose to turn on Quo Sync (optional, and it needs a Quo account), your chats and memories are uploaded only after being encrypted on your device with a key we never receive, so we still can’t read them. To fix crashes and improve the app, Quo collects limited usage and crash data that never includes your content: in the EU and EEA only if you allow it, and anywhere you can turn it off at any time in Settings.</p></div>

<h2>Who we are</h2>
<p>Quo is made by {COMPANY} (“we”, “us”), {COMPANY_DETAILS}. We are the controller of the limited personal data described in this policy. For any privacy question or request, email {MAIL}.</p>

<h2>What stays on your device</h2>
<p>The following is processed on your device and is never sent to us or to any AI service in a form anyone can read:</p>
<ul>
<li>Your messages and the AI’s replies</li>
<li>Documents and photos you attach</li>
<li>Voice input, which is transcribed by a speech model running on your device</li>
<li>Memories (what the AI saves about you in the Android app, and what you add yourself in Quo Web and the desktop app), and your settings. Offline models read your memories; cloud models never receive them.</li>
</ul>
<p>Read-aloud uses your device’s built-in text-to-speech engine. You don’t need an account to use Quo. We cannot see, read or recover your conversations. That stays true if you use Quo Sync, described below, because what it uploads is encrypted on your device with a key only you hold.</p>

<h2>Information we collect</h2>
<h3>Usage and crash data</h3>
<p>Quo uses Google Firebase Analytics and Firebase Crashlytics to understand how the app is used and to fix problems. This collects:</p>
<ul>
<li><strong>App events</strong>, such as the app being opened, a model being downloaded or loaded, a chat being started, the upgrade screen being shown, and purchases (product, price and currency)</li>
<li><strong>Performance and error information</strong>, such as load times, short error codes and crash reports (the technical state of the app when it crashed)</li>
<li><strong>Device and app information</strong>, such as device model, operating system version, language and app version</li>
<li><strong>Pseudonymous identifiers</strong> generated by Firebase for your installation of the app (not your name, email or the advertising ID)</li>
<li><strong>Approximate location</strong> at country or region level, which Google derives from your IP address</li>
</ul>
<p>This data never includes the content of your chats, prompts, files, photos or voice. Error reports are reduced to short codes so they don’t contain your data.</p>
<p><strong>In the EU and EEA</strong>, Quo asks for your consent first and collects no usage or crash data unless you choose “Allow”. <strong>Elsewhere</strong>, collection is on by default. Wherever you are, you can change your choice at any time in <strong>Settings → Data → Share Usage Analytics</strong>, which turns both analytics and crash reporting on or off.</p>
<p>Quo does not use the advertising ID, does not show ads, does not track you across other apps or websites, and does not sell or share personal data for advertising.</p>
<h3>App configuration</h3>
<p>Quo downloads configuration values from Firebase Remote Config to adjust app behaviour. This request includes the app’s Firebase installation identifier and app version, and never your content. It happens only when usage data collection is allowed; otherwise Quo uses built-in defaults.</p>
<h3>When you contact us</h3>
<p>If you email us, we receive your email address and whatever you include in your message. We use it only to reply to you.</p>

<h2>Accounts and Quo Sync</h2>
<p>You only need a Quo account to use Quo Sync, which keeps your chats and memories in step between your devices (Quo Web, the desktop app and the Android app), or to buy Quo Pro or a Quo Sync plan. Everything else works without one.</p>
<h3>Your account</h3>
<p>You sign in with your email address: we email you a six-digit code (through our email provider, Resend), which works for 10 minutes. We keep your email address, a one-way hash of the code until it is used or replaced, and records of your plan and credits. So the free trial can be given only once, we also keep a one-way keyed hash of your email address for a year after the trial, even if you delete your account; it can’t be turned back into your address. If you sign up with a friend’s invite link, we record that they invited you, to give the invite credits; we keep that until either of you deletes your account. Staying signed in uses a secure cookie (Quo Web and the desktop app) or a token held in your phone’s secure storage; signing out removes it from that device, and “sign out of all devices” ends every sign-in at once.</p>
<h3>What Quo Sync stores</h3>
<p>If you turn on Quo Sync, each chat and memory is encrypted on your device before it is uploaded, with a key made from a recovery key that you save and that we never receive. We store the encrypted data, a random identifier for each item, its size and when it last changed, and a small encrypted check value that lets a new device confirm your recovery key. The names of attached files are part of the encrypted data; the files, photos and models themselves are never synced.</p>
<p>We can’t read, search or recover your synced chats and memories, and if you lose your recovery key nobody can open them. We can tell that your account uses Quo Sync, roughly how many items it holds, how big they are and when they changed, but not what they say.</p>
<h3>Payments</h3>
<p>Quo Pro, Quo Sync and credit packs bought on the web or in the desktop app are sold through Link, the merchant of record service of our payment provider Stripe (Stripe Managed Payments), which collects your payment details and handles tax. We receive your email address and the status of your plan or purchase, never your card details.</p>
<h3>Deleting your account</h3>
<p>You can delete your account yourself at any time (<strong>Settings → Sync</strong> in the Android app, <strong>Plan &amp; credits</strong> in Quo Web and the desktop app; see <a href="/delete-account/">how to delete your account</a>), as long as you have no running plan; cancel that first. Deleting it removes your synced chats and memories, your credits and your plan records from our systems. The chats and memories on your devices stay. Stripe keeps its own records of purchases, as the law requires.</p>

<h2>Downloads and purchases</h2>
<p>AI models are downloaded from Hugging Face, a public model host, or, if you add a custom model, from the web address you enter. On Android, the starter model may instead be delivered by Google Play. As with any download, the host receives standard request information such as your IP address and is responsible for it under its own privacy policy.</p>
<p>The optional Premium upgrade is bought through Google Play or the App Store, which process your payment under their own privacy policies. We receive confirmation of the purchase (such as the product and its status), never your payment details.</p>

<h2>Notifications and permissions</h2>
<p>If you allow notifications, Quo shows notifications generated on your device (for example when a long reply finishes). Quo does not use a push notification service.</p>
<p>Quo asks for access to the microphone (voice input), camera and photos (to attach images) and files (to attach documents) only when you use those features. What they capture is processed on your device.</p>

<h2>This website</h2>
<p>This website uses no cookies, trackers or analytics scripts. It runs on our own server in the UK, behind Cloudflare, which delivers it and protects it from attacks. Our server and Cloudflare process standard request information (such as IP address, browser type and the pages requested) to deliver and secure the site.</p>

<h2>Quo Web and Quo for desktop</h2>
<p>With offline models, everything happens on your computer: your chats are saved only in your browser’s or the app’s storage on that computer, and nothing you type is sent anywhere. Models are downloaded once from Hugging Face, the desktop app checks GitHub for updates, and when Quo starts it asks our server which cloud models are available, sending nothing you type; like any download, these requests show your IP address to those services.</p>
<p>Quo also runs as a Space on Hugging Face (huggingface.co/spaces/Quo-AI/quo), with offline models only. That copy is hosted by Hugging Face, which receives standard request information such as your IP address under its own privacy policy, and it never contacts our server. Your chats stay in your browser there too.</p>
<p>Files you attach (PDFs, text files and photos) are read on your computer. With an offline model they stay there. With a cloud model, or a model you reach with your own account (your own API key, or Claude Agent with your own Claude Code login), they go with your message to that model’s provider: documents as text, and photos only to models that read images. Attached files are never synced. Voice input turns your speech into text on your computer: the speech model (about 80 MB) is downloaded once from Hugging Face, and your audio is neither saved nor sent anywhere. Read aloud uses your system’s own voices. The desktop app runs the AI in a separate program on your computer (llama.cpp) that can only be reached from your own computer, with a key that only the app knows.</p>
<h3>Optional cloud model</h3>
<p>Quo Web and the desktop app also offer a free cloud model, clearly marked and used only when you pick it. When you do, the messages in that chat are sent through our server to OpenRouter, which passes them to the model’s provider (for example OpenAI) to write the reply. We only use providers that don’t train on your messages, and our server doesn’t store them. Most of these providers keep nothing; with some models, such as OpenAI’s and Google’s, your messages may be kept for a limited time, only to check for abuse.</p>
<p><strong>Your earlier chats.</strong> A model that works with tools (in Code mode, and in chats in the desktop app) can search and read the chats saved in Quo when it needs something from them, and the chat shows each time it does. With an offline model this stays on your device. With a cloud model, a model you reach with your own API key, or Claude Agent, what it reads goes to that model’s provider with the rest of the conversation. Pictures and the contents of attached files are never read this way, only their names.</p>
<p>In <strong>Code mode</strong> (desktop app, only when you turn it on and choose a project folder) with an offline model, nothing leaves your computer. With a paid cloud model, the files Quo reads from that folder, and the output of commands you approve, are sent to the model’s provider as part of the conversation, in the same way. For a big job the model can give parts of the work to helpers, which use the chat’s model; if you choose another model for the helpers that only read (in the Code mode settings), what they read goes to that model’s provider. Quo never reads secrets files (such as .env files and keys), changes a file or runs a command only after you confirm it in a window the page can’t click (apart from a few read-only checks, such as <code>git status</code>, that run on their own and can’t change anything), and has no internet access other than downloading public GitHub repositories you or the model ask to look at, web search when it is on, and pushing your project to its own remote (such as your GitHub repository) when you ask and approve that push.</p>
<p><strong>Tool servers (MCP)</strong> are programs you add yourself to the desktop app’s tool servers file, to give models more tools (such as your calendar or GitHub). Each runs on your computer only after you turn it on and confirm exactly what it runs, and Quo asks you before each of its tools is used. You can also add a tool server that is on the web, by its address: Quo connects to it only after you have seen that address and turned it on, and what a model sends to its tools (which you approve each time) goes to that server. If such a server asks you to sign in, you do that in your own browser; Quo keeps the sign-in on your computer, encrypted, and sends it only to that server. What a tool returns goes to the model of that chat as part of the conversation: it stays on your computer with an offline model, and goes to the model’s provider with a cloud model. What a tool server itself sends or stores is up to that tool server; Quo doesn’t send it anything but the tool calls you approve.</p>
<h3>Web search</h3>
<p>Models can search the web when they decide a message needs it; there is no switch in the chat. You can turn searching off in <strong>Models &amp; storage → Web</strong>: it is allowed by default for cloud models and your own API keys, and off for offline models until you turn it on, so an offline chat stays offline. In the desktop app, models can also read pages. When it is on, the words the model searches for go to the search service you chose (Brave Search, Tavily or Exa with your own key, a SearXNG address, or DuckDuckGo; without a key, only when DuckDuckGo is blocked, Exa's or Parallel's own free search), and pages are fetched by your computer, not through our servers. Quo opens addresses you wrote, that a search returned, or that a page it read links to; before any other address it shows you the whole address and asks, unless you allowed that site or let models open any address (off until you turn it on, after a warning). It never opens addresses on your own computer or network, or ones with a key or password in them. Keys for search services are kept like other API keys. In a browser, web search is done by OpenRouter or Anthropic, if you use your own key with them.</p>
<p>With Quo&rsquo;s cloud models, when the model decides to search, the words it searches for go through OpenRouter to its search partner, Exa, and the results come back to the model. The free model includes a few searches a day.</p>
<h3>Making images</h3>
<p>When you ask for an image, the model you are chatting with writes a description of it (a prompt). That prompt, and the image you ask to change if you ask for a change, goes through our server to OpenRouter and on to an image model’s provider, which makes the image. Only providers that don’t train on what they receive are used. They may keep it for a limited time under their own policies, for example to check for abuse; our server doesn’t store the prompt or the image. With an offline model, the prompt is written on your device, and Quo asks before it sends the prompt (only the prompt) to make the picture in the cloud, unless you told it not to ask. In the desktop app, if you download an image model (Models &amp; storage), offline chats make their images <strong>on your computer</strong> instead: nothing about them, not the prompt and not the image, leaves it. A change to a picture is made on your computer too: by a model that changes pictures, or made again from the changed prompt. Images you make are kept on your device and are not synced. A few images a day are free (a change to an image counts as two).</p>
<h3>Your own API keys</h3>
<p>You can also use models with an API key of your own (from OpenRouter, Anthropic, OpenAI, Google, xAI, DeepSeek, Mistral, Groq, or a server you run yourself), with no Quo account. When you do, the messages in that chat, and in Code mode the files Quo reads, go <strong>straight from your computer to that provider</strong>, under that provider’s terms and privacy policy. They do not go through our servers, and we never see your key or your messages. In the desktop app your key is saved encrypted by your operating system’s secure storage (where it has none, it is kept in memory until you quit) and the app’s pages can never read it back; in a browser it is saved in that browser only. Keys are never synced and never sent to us. Memories are not sent to these models, as with our own cloud model; files you attach go with your message.</p>
<p><strong>Claude Agent</strong> (desktop app) uses Claude Code, Anthropic’s own program, which you install and sign in to yourself. Quo starts your copy of it on your computer, only once you choose to use it; your messages go from your computer to Anthropic under your own Claude plan or key, and what you use counts against that plan, not ours. After that Quo also starts it now and then to keep its list of models up to date; Claude Code then contacts Anthropic, and may try a model with a one-word message to see whether you can use it. They do not go through our servers. Quo never sees, stores or passes on your Claude sign-in, and it turns Claude Code’s own tools off, so in Code mode every change still needs your OK in Quo. Memories are not sent, as with other online models.</p>
<p>To keep the free allowance fair, our server counts how many cloud messages are sent each day per device and per IP address. It stores these counts under one-way keyed hashes, never the IP address or the app’s random device ID itself, and deletes them after two days. We also keep daily totals of how many cloud requests were made and what they cost, with nothing about who made them.</p>
<p>Some model makers don’t offer their models in every country. So our server uses the country Cloudflare reports for each cloud request to offer only the models allowed there, and for nothing else; where the usual free model isn’t allowed, the free model is an open one.</p>

<h2>Why we use your data (legal bases)</h2>
<p>Where UK or EU data protection law applies, we rely on:</p>
<ul>
<li><strong>Consent</strong> for usage and crash data in the EU and EEA. You can withdraw it at any time in Settings.</li>
<li><strong>Legitimate interests</strong> for usage and crash data elsewhere, including the UK (keeping Quo working and improving it), for website logs (security) and for replying to emails. We keep this data minimal and pseudonymous, and you can switch off usage and crash data at any time.</li>
<li><strong>Performance of a contract</strong> to provide Premium after you buy it, to answer your messages when you choose a cloud model, and to sign you in and provide Quo Sync and your plan if you have an account.</li>
<li><strong>Legitimate interests</strong> for counting free cloud messages, to stop abuse of the free allowance.</li>
<li><strong>Legal obligations</strong>, for example keeping purchase and tax records.</li>
</ul>

<h2>Service providers and international transfers</h2>
<p>This website, Quo Web and our server run on our own server in the UK. Google (Firebase), Cloudflare (which delivers and protects them), Neon (our database, in London) and Resend (sign-in emails) process data for us as service providers, Vercel runs our old web addresses for older versions of the apps, and Stripe, through Link, sells Quo Pro, Quo Sync and credit packs as merchant of record. When you choose a cloud model, OpenRouter and that model’s provider process those messages to answer them. They may process it outside the UK and EU, including in the United States. Where they do, the transfer is protected by recognised safeguards such as the EU–US Data Privacy Framework and its UK Extension, or Standard Contractual Clauses.</p>

<h2>How long we keep data</h2>
<ul>
<li><strong>Your content</strong> stays on your device until you delete it. You can delete individual chats, clear all chats or memories (in Settings, in every app), or uninstall the app to remove everything.</li>
<li><strong>Usage data</strong> is kept by Google for no longer than 14 months.</li>
<li><strong>Crash reports</strong> are kept by Google for about 90 days.</li>
<li><strong>Emails</strong> are kept only as long as needed to help you.</li>
<li><strong>Server logs</strong> (IP address, the page or request, the page you came from, browser type, the country Cloudflare reports, and when) are kept on our server for 14 days, and by Cloudflare and Vercel under their retention policies. We count totals from them, such as visitors a day, popular pages, the sites that link to us and countries; nothing is kept about you as a person.</li>
<li><strong>Cloud messages</strong> aren’t stored by us, and the providers we use don’t train on them. Most providers keep nothing; with some models, such as OpenAI’s and Google’s, messages may be kept for a limited time, only to check for abuse. Image prompts and images may be kept by the image model’s provider for a limited time, under its own policy.</li>
<li><strong>Free cloud message counts</strong> are deleted after two days.</li>
<li><strong>Your account</strong> (email address, plan and credit records) is kept until you delete it. A sign-in code stops working after 10 minutes. The hash that stops a second free trial is kept for a year after the trial, also after you delete your account.</li>
<li><strong>Quo Sync data</strong> is kept until you delete it or your account. If your plan ends, it stays for 180 days (you can still download it to your devices), we email you once 30 days before it is deleted, and then it is deleted for good. Records that tell your other devices a chat was deleted are removed after 90 days.</li>
</ul>

<h2>Security</h2>
<p>Your content is protected by your device’s own security and, unless you use Quo Sync, never leaves it. Quo Sync data is encrypted on your device (AES-256-GCM) before it is uploaded, and the key never leaves your devices. The limited data sent to our service providers is encrypted in transit.</p>

<h2>Children</h2>
<p>Quo is not directed at children under 13, and we do not knowingly collect personal data from them. If you believe a child has used Quo and data was collected, contact us and we will help.</p>

<h2>Your rights</h2>
<p>Depending on where you live, you may have the right to access, correct or delete your personal data, to restrict or object to its use, and to data portability. You can withdraw consent or object to usage and crash data at any time by turning it off in Settings. To make a request, email {MAIL}. If you have a Quo account you can delete it yourself, and everything we hold for it, as described above. For usage and crash data, which isn’t linked to an account, we may need information from your device (such as its analytics identifier) to find what’s linked to you.</p>
<p>If you are in the UK, you can complain to the Information Commissioner’s Office (ico.org.uk). If you are in the EU, you can complain to your local data protection authority. We would appreciate the chance to resolve your concern first.</p>
<h3>California residents</h3>
<p>In the past 12 months we have collected the categories described above: identifiers (pseudonymous app identifiers), internet or other electronic activity (app usage), approximate geolocation, and commercial information (purchase records). We use them only for the purposes in this policy. We do not sell or share personal information, as those terms are defined under California law, and we do not use sensitive personal information. You have the right to know, delete and correct your personal information, and we will not discriminate against you for exercising these rights.</p>

<h2>Changes</h2>
<p>We may update this policy. We will post the new version here with a new date, and tell you in the app if a change is significant.</p>

<h2>Contact</h2>
<p>{COMPANY}, 82 James Carter Road, Mildenhall, IP28 7DE, United Kingdom.<br>{MAIL}</p>
'''

terms = f'''<h1>Terms of Use</h1>
<p class="meta">Last updated {UPDATED}</p>
<p>These terms are an agreement between you and {COMPANY} (“we”, “us”), {COMPANY_DETAILS}, for your use of the Quo app. By downloading or using Quo, you agree to them. If you don’t agree, please don’t use Quo.</p>

<h2>Who can use Quo</h2>
<p>You must be at least 13 to use Quo. If you are under 18, or under the age of majority where you live, you need permission from a parent or guardian.</p>

<h2>Your licence</h2>
<p>We give you a personal, non-exclusive, non-transferable licence to use Quo on devices you own or control, in line with these terms and the rules of the app store you got it from. You may not copy, modify or redistribute the app, get around its paid features, or reverse engineer it except where the law allows.</p>

<h2>AI models</h2>
<p>The AI models in Quo are created by third parties and downloaded to your device. Each is provided under its own licence, and your use of a model must follow that licence. In particular:</p>
<ul>
<li><strong>Llama 3.2</strong> is licensed under the <a href="https://www.llama.com/llama3_2/license/">Llama 3.2 Community License</a>, Copyright © Meta Platforms, Inc. All Rights Reserved. Your use must follow Meta’s <a href="https://www.llama.com/llama3_2/use-policy/">Acceptable Use Policy</a>. Built with Llama.</li>
<li><strong>Gemma 3</strong> is provided under and subject to the <a href="https://ai.google.dev/gemma/terms">Gemma Terms of Use</a>, and its use restrictions, including the <a href="https://ai.google.dev/gemma/prohibited_use_policy">Gemma Prohibited Use Policy</a>, apply to you.</li>
<li>Other models, including Qwen, Gemma 4, Ministral and Phi, are provided under open-source licences such as Apache 2.0 and MIT. Each model’s licence is on its Hugging Face page.</li>
</ul>

<h2>Acceptable use</h2>
<p>Don’t use Quo to break the law, to harm others, or in ways the model licences above prohibit. You are responsible for what you ask Quo and for how you use its responses.</p>

<h2>AI output</h2>
<p>Responses are generated by AI models running on your device. They can be inaccurate, incomplete, out of date or offensive. Don’t rely on Quo for medical, legal, financial or other professional advice, and check important information independently.</p>

<h2>Your content</h2>
<p>Your chats, files and memories belong to you and stay on your device unless you turn on Quo Sync. We can’t read them either way, so we can’t back them up or restore them for you. If you uninstall Quo, clear its data or lose your device, they are gone, unless you have a synced copy and your recovery key.</p>

<h2>Accounts, Quo Pro and Quo Sync</h2>
<p>You don’t need an account to use Quo. An account (an email address, confirmed with a code) is needed for Quo Sync, and for Quo Pro and paid cloud models. Keep your sign-in secure: you’re responsible for what is done with your account. You can delete your account yourself at any time (<strong>Settings → Sync</strong> in the Android app, <strong>Plan &amp; credits</strong> in Quo Web and the desktop app), once any running plan has been cancelled.</p>
<h3>Buying a plan or credits</h3>
<p>Quo Pro, Quo Sync and credit packs are bought on the web or in the desktop app and are sold through Link, Stripe’s merchant of record service, which takes the payment and handles tax. The price, renewal and cancellation terms are shown at checkout. Credits are ready to use as soon as you pay; by agreeing to these terms at checkout you ask for that, and you agree that a refund within 14 days leaves out the credits you have already used. Cancelling stops renewal; the plan runs to the end of the period you paid for. Refunds are explained in our <a href="/refunds/">refund policy</a>.</p>
<h3>Quo Pro and credits</h3>
<p>Paid cloud models and making images use credits. Each model shows what a typical message costs before you choose it. Credits come from:</p>
<ul>
<li><strong>The trial.</strong> Each email address gets 25 free credits once, which last 90 days.</li>
<li><strong>Quo Pro</strong> ($12 a month or $99 a year). It gives 1,000 credits each month, which last until the next month’s arrive, and includes Quo Sync.</li>
<li><strong>Credit packs</strong> (1,000 credits for $12, 2,750 for $30 or 6,000 for $60). One-off purchases; their credits last 12 months.</li>
<li><strong>Invites.</strong> A friend who signs up with your invite link gets 25 extra credits, if both the account and the email address are new. When they first buy credits or a plan, you get 50, for up to 20 friends; if that purchase is refunded, your 50 go too. Invite credits last 12 months. We may withhold them if invites are misused.</li>
</ul>
<p>Credits that expire first are used first. Credits have no cash value and can’t be transferred to another account.</p>
<h3>Quo Sync</h3>
<p>Quo Sync keeps your chats and memories in step between your devices. It is included with Quo Pro, or can be bought on its own as a yearly plan ($24 a year).</p>
<ul>
<li><strong>Your recovery key.</strong> Your synced chats are encrypted with a key made from a recovery key that only you hold. We can’t see it and can’t reset it. If you lose it, nobody can open the cloud copy. The chats on your devices aren’t affected, and you can delete the cloud copy and start again.</li>
<li><strong>Limits.</strong> One account can hold up to 250 MB of synced data and 20,000 chats. A single chat larger than about 1 MB stays on your device and isn’t synced. Photos, files and models aren’t synced.</li>
<li><strong>It isn’t a backup.</strong> Sync copies changes both ways, so deleting a chat on one device deletes it everywhere. Keep your own copy of anything you can’t afford to lose.</li>
<li><strong>When a plan ends.</strong> For 180 days you can still open Quo Sync and download your synced chats to your devices, but you can’t upload new changes. We email you once, 30 days before the cloud copy is deleted for good. Getting a plan again before then picks up where you left off.</li>
<li><strong>Availability.</strong> We aim to keep Quo Sync running but don’t promise it will always be available. Your chats always work on your device without it.</li>
</ul>

<h2>Premium</h2>
<p>Premium is an optional one-time purchase that unlocks additional models and features for the Google Play or Apple account you bought it with. Prices vary by country and are shown before you buy. You can restore your purchase on another device with the same account using <strong>Restore Purchases</strong> in Settings. Purchases are processed by Google Play or the App Store, and refunds are handled under their policies and your legal rights.</p>

<h2>Changes to Quo</h2>
<p>We improve Quo over time and may add, update or remove features and models. Third-party models can change or become unavailable. Quo is designed to run on a wide range of devices, but some models need more memory or storage than some devices have.</p>

<h2>Disclaimers and liability</h2>
<p>Quo is provided “as is” and “as available”. To the extent the law allows, we make no warranties about Quo, its models or their output.</p>
<p>To the extent the law allows, we are not liable for indirect or consequential losses, or for loss of data, arising from your use of Quo, and our total liability to you is limited to the amount you paid us for Premium, Quo Pro or Quo Sync. Nothing in these terms limits liability for death or personal injury caused by negligence, for fraud, or for anything else that cannot be limited by law, and nothing affects your statutory rights as a consumer.</p>

<h2>Ending these terms</h2>
<p>You can stop using Quo at any time by uninstalling it, and you can cancel a plan or delete your account as described above. We may suspend your licence, or an account, if you seriously breach these terms or abuse the service (for example, by using Quo Sync to store things that aren’t Quo chats).</p>

<h2>Apple App Store</h2>
<p>If you downloaded Quo from the App Store, Apple’s <a href="https://www.apple.com/legal/internet-services/itunes/dev/stdeula/">Standard End User License Agreement</a> also applies. These terms are between you and us, not Apple. Apple has no obligation to provide maintenance or support for Quo and is not responsible for Quo, any claims relating to it (including product liability, legal compliance and intellectual property claims) or its content. Apple and its subsidiaries are third-party beneficiaries of these terms and may enforce them against you.</p>

<h2>Governing law</h2>
<p>These terms are governed by the laws of England and Wales, and the courts of England and Wales have jurisdiction. If you are a consumer living elsewhere, you keep the protection of the mandatory laws of your country and can bring a claim in your local courts.</p>

<h2>Changes and contact</h2>
<p>We may update these terms. We will post the new version here with a new date, and tell you in the app if a change is significant. Questions: {MAIL}.</p>
'''

faq = [
    ('Does Quo need an internet connection?',
     'Only to download an AI model. After that, Quo works fully offline.'),
    ('Where are my chats stored?',
     'On your device. If you turn on Quo Sync (optional, and it needs a Quo account), encrypted copies are also kept so your other devices can have them, and we can’t read them. Without Quo Sync there is no server copy, so if you uninstall the app or clear your chats, they are gone for good.'),
    ('What is Code mode?',
     'A coding agent in the desktop app. Ask for something in a project and Quo works in that folder: it reads the code, makes changes, runs your tests, commits and, if you ask, pushes and gives you a link to open a pull request. You approve every change, command, commit and push in a window the page can’t click (read-only checks like <code>git status</code> run on their own), and it never reads files like .env or private keys. Plan mode makes it read-only, and Undo puts changed files back. It reads PDF, Word, PowerPoint, Excel and OpenDocument files too, so you can also ask about a folder of documents. With a cloud model the files it reads go to the model’s provider; with an offline model they stay on your computer. Settings are in <strong>Models &amp; storage → Code</strong>.'),
    ('Can I use my own API key?',
     'Yes, with no Quo account. In <strong>Models &amp; storage → Your keys</strong>, pick a provider (OpenRouter, Anthropic, OpenAI, Google, xAI, DeepSeek, Mistral or Groq), paste your key and choose the models you want. You can also add a server of your own, such as Ollama or LM Studio. Messages go straight from your computer to the provider, not through Quo, and you pay the provider directly. In the desktop app the key is kept in your system’s secure storage and the page can’t read it back. Code mode works with these models too.'),
    ('Can Quo search the web?',
     'Yes. There is no switch to press: the model searches when it decides a message needs it, like Claude and ChatGPT do. Quo’s cloud models, the free one included, search through OpenRouter (a few searches a day on the free model). In the desktop app, models with your own key and offline models can also search and read pages, with the service you pick in <strong>Models &amp; storage → Web</strong>: Brave Search, Tavily or Exa with your own key, your own SearXNG, or DuckDuckGo with nothing to set up. Searching is allowed by default for online models and off for offline ones, and can be changed there. The search words leave your computer; nothing else does. Offline, it switches itself off.'),
    ('What is Quo Sync?',
     'It keeps your chats and memories in step between your devices (the Android app, Quo Web and the desktop app), end-to-end encrypted: they’re scrambled on your device with a key only you hold, so we can’t read them. Turn it on in <strong>Settings → Sync</strong> in the Android app, or from the sidebar in Quo Web and the desktop app. It’s included with Quo Pro, or can be bought on its own. Photos, files and models aren’t synced.'),
    ('I lost my Quo Sync recovery key.',
     'Nobody can recover it, not even us, because that’s what keeps your chats private. Your chats on your devices are still there. Open Quo Sync, choose to delete the cloud copy, and turn Quo Sync on again from a device that has your chats: it uploads them afresh with a new key.'),
    ('How do I delete my Quo account?',
     'In the Android app: <strong>Settings → Sync → Delete my Quo account</strong>. In Quo Web or the desktop app: <strong>Plan &amp; credits → Delete my account</strong>. It deletes your synced chats and memories, credits and plan records, and leaves the chats on your devices. If you have a running plan, cancel it first. If you can’t sign in, email us from the address on the account and we’ll do it for you. Full steps: <a href="/delete-account/">how to delete your account</a>.'),
    ('Why are replies slow on my phone?',
     'The AI runs on your phone’s processor. Lighter models reply faster; larger models are more capable but slower, especially on older phones. You can switch models in Settings.'),
    ('How do I restore my Premium purchase?',
     'Open Settings and tap <strong>Restore Purchases</strong>, signed in with the same Google Play or Apple account you bought it with.'),
    ('How do I turn off analytics?',
     'Settings → Data → Share Usage Analytics. Quo never sends your chats, prompts or files either way.'),
    ('How do I delete my data?',
     'Your chats and memories are on your device: delete them in Settings, or uninstall Quo to remove everything. If you use Quo Sync, delete your account to remove the cloud copy too (see below). For the limited usage data described in our <a href="/privacy/">Privacy Policy</a>, email us.'),
    ('Where can I use Quo?',
     'In your browser at <a data-link="webapp" href="https://app.quo.computer/">Quo Web</a> (Chrome or Edge work best), as a <a href="/#desktop">desktop app</a> for Mac, Windows and Linux, and on Android. The iPhone app is coming soon. Each keeps its chats on that device only.'),
    ('Why are replies slow in my browser?',
     'Chrome and Edge can use your graphics card, which makes replies much faster. Firefox and Safari run Quo on your processor. If you’d rather not switch browsers, use the desktop app.'),
    ('My computer warns about the desktop app. Is it safe?',
     'The app is built from the open-source code on GitHub by an automated release process. Until our signing certificates are in place, macOS may ask you to confirm it in System Settings › Privacy &amp; Security (Open Anyway), and Windows may show “More info › Run anyway”.'),
    ('Can I report a bug or suggest a feature?',
     'Yes, please. Open an issue on <a href="https://github.com/quo-ai/quo/issues/new/choose">GitHub</a>, or email us.'),
]
faq_html = ''.join(f'<details><summary>{q}</summary><p>{a}</p></details>' for q, a in faq)
# The same questions as structured data, so search engines and AI answers can quote them exactly (structured_data.py).
faq_data = questions(faq)
support = f'''<h1>Support</h1>
<p class="meta">We’re happy to help.</p>
<div class="summary"><p>Email {MAIL} and we’ll get back to you. Please mention your device (phone model, or computer and browser) and the version of Quo you have.</p></div>
<h2>Common questions</h2>
{faq_html}

{faq_data}'''

brand = '''<h1>Brand assets</h1>
<p class="meta">Logos, colours, screenshots and how to describe Quo.</p>
<div class="summary"><p>Writing or making a video about Quo? Use anything on this page. Please don't change the logo's shape or colours, and don't use it in a way that suggests we endorse your product. Forks of the code need their own name and icon (<a href="https://github.com/quo-ai/quo/blob/master/TRADEMARKS.md">see TRADEMARKS.md</a>).</p></div>
<p><a class="btn solid" href="/assets/brand/quo-brand-kit.zip" download>Download everything (.zip)</a></p>

<h2>Logo</h2>
<p>The mark is a speech bubble shaped like a Q, with an orbit around it. Use the full logo where there's room, and the mark on its own for small spaces and avatars. Leave clear space around it at least as wide as the Q's tail.</p>
<div class="brand-grid"><div class="brand-tile"><div class="art light"><img src="/assets/brand/quo-lockup.svg" alt="Logo"></div><div class="tile-meta"><span>Logo</span><nav><a href="/assets/brand/quo-lockup.svg" download>SVG</a><a href="/assets/brand/quo-lockup.png" download>PNG</a></nav></div></div><div class="brand-tile"><div class="art indigo"><img src="/assets/brand/quo-lockup-white.svg" alt="Logo, reversed"></div><div class="tile-meta"><span>Logo, reversed</span><nav><a href="/assets/brand/quo-lockup-white.svg" download>SVG</a><a href="/assets/brand/quo-lockup-white.png" download>PNG</a></nav></div></div><div class="brand-tile"><div class="art tint"><img src="/assets/brand/quo-mark-indigo.svg" alt="Mark"></div><div class="tile-meta"><span>Mark</span><nav><a href="/assets/brand/quo-mark-indigo.svg" download>SVG</a><a href="/assets/brand/quo-mark-indigo.png" download>PNG</a></nav></div></div><div class="brand-tile"><div class="art ink"><img src="/assets/brand/quo-mark-white.svg" alt="Mark, reversed"></div><div class="tile-meta"><span>Mark, reversed</span><nav><a href="/assets/brand/quo-mark-white.svg" download>SVG</a><a href="/assets/brand/quo-mark-white.png" download>PNG</a></nav></div></div><div class="brand-tile"><div class="art light"><img class="icon" src="/assets/brand/quo-app-icon.svg" alt="App icon"></div><div class="tile-meta"><span>App icon</span><nav><a href="/assets/brand/quo-app-icon.svg" download>SVG</a><a href="/assets/brand/quo-app-icon-1024.png" download>PNG</a></nav></div></div><div class="brand-tile"><div class="art tint"><img src="/assets/brand/quo-mark-ink.svg" alt="Mark, one colour"></div><div class="tile-meta"><span>Mark, one colour</span><nav><a href="/assets/brand/quo-mark-ink.svg" download>Mark SVG</a><a href="/assets/brand/quo-wordmark-ink.svg" download>Wordmark SVG</a></nav></div></div></div>

<h2>Colour</h2>
<p>Electric indigo on a near-white or deep ink ground is Quo. Use solid indigo for one thing per view: the main action or the mark. Ink and Ground do everything else. In the apps, Cloud marks anything that runs off the device.</p>
<div class="swatches"><div class="swatch"><i class="sw-indigo"></i><span>Indigo</span><code>#3B2EFF</code></div><div class="swatch"><i class="sw-ink"></i><span>Ink</span><code>#131522</code></div><div class="swatch"><i class="sw-ground"></i><span>Ground</span><code>#F9FAFD</code></div><div class="swatch"><i class="sw-dark"></i><span>Dark</span><code>#0D0F16</code></div><div class="swatch"><i class="sw-cloud"></i><span>Cloud</span><code>#006D8F</code></div></div>

<h2>Type</h2>
<p>Atkinson Hyperlegible Next for everything: heavy and slightly tight for headlines, Regular for text. Atkinson Hyperlegible Mono for code and figures. Both are free (SIL Open Font License) and bundled with the apps and this site, so nothing loads from a font service.</p>

<h2>Name and description</h2>
<ul>
<li>In running text, write <strong>Quo</strong>. In titles, store listings, handles and anywhere people search, write <strong>Quo AI</strong>, so Quo isn't mixed up with other products called Quo. Never “QUO”.</li>
<li><strong>One line:</strong> Quo is a private AI assistant that works offline.</li>
<li><strong>Short:</strong> Quo is a free, open-source AI assistant that runs on your own device. It works without internet, needs no account, and nothing you type leaves your device.</li>
<li><strong>Long:</strong> Quo runs open AI models such as Qwen, Gemma and Llama directly on your computer or phone, using llama.cpp. It's available in the browser (Chrome and Edge use your graphics card through WebGPU), as a desktop app for Mac, Windows and Linux, and on Android (iPhone coming soon), with more than 11,000 installs. Quo is open source under Apache 2.0 and made by Astra Labs Ltd in the UK.</li>
</ul>

<h2>Screenshots</h2>
<ul>
<li><a href="/assets/shots/hero-light.webp" download>Quo Web, a chat with Wi-Fi off</a> (2560 × 1600), or <a href="/assets/shots/hero-dark.webp" download>in Dark</a></li>
<li><a href="/assets/shots/code-light.webp" download>The desktop app, Code mode</a> (3200 × 1800), or <a href="/assets/shots/code-dark.webp" download>in Dark</a></li>
<li>Phone (780 × 1688): <a href="/assets/shots/phone-offline-light.webp" download>offline</a>, <a href="/assets/shots/phone-document-light.webp" download>documents</a>, <a href="/assets/shots/phone-vision-light.webp" download>photos</a>, <a href="/assets/shots/phone-thinking-light.webp" download>thinking</a>, each also in Black (<code>-dark</code>)</li>
</ul>

<h2>Contact</h2>
<p>Press and partnerships: <a href="mailto:hello@quo.computer">hello@quo.computer</a>.</p>'''

delete_account = f'''<h1>Delete your Quo account</h1>
<p class="meta">Last updated {UPDATED}</p>
<p>You only have a Quo account if you signed in to use Quo Sync, Quo Pro or paid cloud models. If you never signed in, there is nothing to delete: Quo keeps your chats on your own device.</p>

<h2>Delete it yourself</h2>
<ul>
<li><strong>Android app:</strong> open <strong>Settings → Sync</strong>, then tap <strong>Delete my Quo account</strong> and confirm.</li>
<li><strong>Quo Web and the desktop app:</strong> open <strong>Plan &amp; credits</strong> (from your email address in the sidebar), then choose <strong>Delete my account</strong> and confirm.</li>
</ul>
<p>If you have a running plan (Quo Pro or Quo Sync), cancel it first (<strong>Plan &amp; credits → Manage subscription</strong>), then delete your account.</p>

<h2>What is deleted</h2>
<ul>
<li>Your email address and account</li>
<li>Your synced chats and memories (the encrypted copy on our servers)</li>
<li>Your credits, their history and your plan records</li>
<li>Your invite link, and the record of who invited you and whom you invited</li>
</ul>
<p>It happens straight away. <strong>What stays:</strong> the chats and memories on your own devices, which are not touched; Stripe’s own records of any purchases you made, which it keeps as the law requires; and, for a year after your free trial, a one-way keyed hash of your email address, only so the trial can’t be claimed twice (it can’t be turned back into your address).</p>

<h2>Can’t sign in?</h2>
<p>Email {MAIL} from the address on the account and ask us to delete it. We’ll check it’s you and do it within 30 days. You can also delete only your synced chats and keep the account, from Quo Sync’s settings (<strong>Delete the cloud copy</strong>).</p>
<p>See our <a href="/privacy/">Privacy Policy</a> for what we hold and for how long.</p>
'''

refunds = f'''<h1>Refund policy</h1>
<p class="meta">Last updated {UPDATED}</p>
<p>This policy covers what you buy from us on the web and in the Quo desktop app: Quo Pro, Quo Sync and credit packs. These are sold through Link, Stripe’s merchant of record service, so your payment and any refund go through Link. On your bank statement the payment shows as <strong>LINK.COM* QUO.COMPUTER</strong>.</p>

<h2>14 days to change your mind</h2>
<ul>
<li><strong>Quo Pro.</strong> Ask within 14 days of a payment (your first, or a renewal) and we refund it, less the credits you have already used from it. Each used credit counts as $0.012, the price of a credit in the 1,000-credit pack. The plan then ends.</li>
<li><strong>Credit packs.</strong> Ask within 14 days of buying a pack and we refund the credits you haven’t used, at the price you paid for them. If you haven’t used any, that is the full price.</li>
<li><strong>Quo Sync on its own.</strong> Ask within 14 days of a payment and we refund it in full. The plan then ends.</li>
</ul>
<p>Credits are ready to use as soon as you pay, and they cost us money when you use them. That is why a refund leaves out the credits already used; you agree to this when you accept our terms at checkout. When a payment is refunded, the credits still unused from it are removed from your account.</p>

<h2>How to ask</h2>
<ul>
<li>Use the receipt Link emailed you, or sign in at <a href="https://link.com/">link.com</a> with the email you paid with.</li>
<li>Or email {MAIL} from the address on your Quo account, with the order number from your receipt.</li>
</ul>
<p>Link returns the money to the card or account you paid with.</p>

<h2>After 14 days</h2>
<p>You can cancel a plan at any time (<strong>Plan &amp; credits → Manage subscription</strong>, or at link.com). It stops the next renewal, and the plan runs to the end of the period you paid for. We don’t refund the rest of a period after the first 14 days, and credits that have expired aren’t refunded. If something you paid for didn’t work and we couldn’t fix it, tell us and we’ll refund you.</p>

<h2>Premium in the phone apps</h2>
<p>Premium bought in the Android or iPhone app is sold by Google Play or the App Store. Ask them for a refund: their own policies apply.</p>

<h2>Your legal rights</h2>
<p>Nothing in this policy limits your rights under consumer law.</p>
'''

not_found = '''<div>
  <svg class="mark" viewBox="0 0 900 755" aria-hidden="true"><use href="#quo-mark"/></svg>
  <h1>Nothing here.</h1>
  <p>This page doesn't exist, or it moved.</p>
  <div class="actions"><a class="btn solid" href="/">Go to the home page</a><a class="btn line" data-link="webapp" href="https://app.quo.computer/">Try Quo</a></div>
</div>'''

PAGES = [
    ('privacy/index.html', '/privacy/', 'Privacy Policy — Quo', 'How Quo handles your data: AI runs on your device, and your chats never leave it.', privacy, 'doc'),
    ('terms/index.html', '/terms/', 'Terms of Use — Quo', 'The terms for using Quo, the private AI assistant: your licence, AI models, accounts, Quo Pro, Quo Sync and credits.', terms, 'doc'),
    ('support/index.html', '/support/', 'Support and common questions — Quo', 'Answers to common questions about Quo, the private AI assistant that works offline, and how to reach us.', support, 'doc'),
    ('brand/index.html', '/brand/', 'Brand assets — Quo', 'Quo logos, colours, screenshots and how to describe Quo. Free to use when writing about Quo.', brand, 'doc wide'),
    ('pricing/index.html', '/pricing/', 'Pricing: free on your device, pay only for the cloud — Quo', 'Quo is free on your device. Quo Pro, Quo Sync and credit packs for the cloud models.', PRICING, ''),
    ('models/index.html', '/models/', 'Which AI model runs on my device? — Quo', 'Every open AI model in Quo for phone, browser and desktop: download size, memory it needs, photos, thinking, free or Premium.', models_page(ROOT / 'scripts' / 'models.json'), 'doc wide'),
    ('changelog/index.html', '/changelog/', 'What’s new in Quo: every release', 'Every release of Quo for desktop, web and phone, with what changed.', changelog_page(ROOT.parent / 'CHANGELOG.md'), 'doc'),
    ('refunds/index.html', '/refunds/', 'Refund policy — Quo', 'How to get a refund for Quo Pro, Quo Sync and credit packs.', refunds, 'doc'),
    ('delete-account/index.html', '/delete-account/', 'Delete your Quo account — Quo', 'How to delete your Quo account and the data held for it.', delete_account, 'doc'),
    ('404.html', '/404', 'Page not found — Quo', 'This page doesn’t exist.', not_found, 'not-found'),
    *model_pages(ROOT / 'scripts' / 'models.json'),  # one page per model: model_pages.py
    *platform_pages(ROOT / 'scripts' / 'models.json'),  # one page per place Quo runs: platform_pages.py
    *feature_pages(ROOT / 'scripts' / 'models.json'),  # Claude Agent, Code mode, Hugging Face: feature_pages.py
]
for file, path, title, desc, body, main in PAGES:
    out = ROOT / file
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page(title, desc, body, path, main))
    # The same page as Markdown, for AI agents and programs that ask for it (markdown_pages.py).
    if file.endswith('index.html'):
        (out.parent / 'index.md').write_text(markdown_page(title, desc, body, SITE + path, SITE))

# The home page is written by hand; only its questions' structured data is written here, from the questions the page
# shows, so the two can't drift apart.
asked = re.search(r'<h2>Questions\.</h2>(.*?)</section>', home, re.S).group(1)
asked = re.findall(r'<summary>(.*?)</summary><p>(.*?)</p></details>', asked, re.S)
MARK = ('<!-- questions-data: written by scripts/generate-pages.py -->', '<!-- /questions-data -->')
assert asked and all(mark in home for mark in MARK), 'the home page lost its questions or their structured-data marks'
updated_home = re.sub(re.escape(MARK[0]) + '.*?' + re.escape(MARK[1]), lambda _: f'{MARK[0]}\n{questions(asked)}\n{MARK[1]}', home, flags=re.S)
if updated_home != home:
    (ROOT / 'index.html').write_text(updated_home)
home_title = re.search(r'<title>(.*?)</title>', home, re.S).group(1)
home_desc = re.search(r'<meta name="description" content="([^"]*)"', home).group(1)
(ROOT / 'index.md').write_text(markdown_page(home_title, home_desc, re.search(r'<main id="main">.*?</main>', home, re.S).group(0), SITE + '/', SITE))

# The sitemap (the home page and every page above but the 404) and llms.txt: site_files.py.
write_sitemap(ROOT, SITE, [('/', 'index.html')] + [(path, file) for file, path, *_ in PAGES if path != '/404'])
write_llms(ROOT, SITE, COMPANY, EMAIL, platform_links(), feature_links())
print('wrote', len(PAGES), 'pages + sitemap.xml, llms.txt')
