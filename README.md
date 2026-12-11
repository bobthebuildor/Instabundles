# Instabundles
A Discord bot that notifies users of new Humble, Fanatical and other digital retailers' bundles.

### if you're a hack club reviewer, I miss-clicked ship again and forgot to leave a message.
### please dm me on slack (@bobby) and let me know if there's any console errors or anything on your end,
### as it works fine for me

![Example of the notification](./assets/demo.png)

## Requirements
- [Node.js](https://nodejs.org/) (v22+ recommended)
- [PostgreSQL](https://www.postgresql.org/)
- A Discord Bot Token & Application ID (from the [Discord Developer Portal](https://discord.com/developers/applications))
- Impact.com API credentials *(Optional -- for affiliate links)*

## Installation

1. **Clone the repository and install dependencies:**
   ```bash
   git clone https://github.com/bobthebuildor/instabundles.git
   cd instabundles
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your credentials:
   ```bash
   cp .env.example .env
   ```

3. **Set up the database:**
   ```bash
   npm run migrate
   ```

4. **Build and start the bot:**
   ```bash
   npm run build
   npm start
   ```

## Usage
Once the bot is running and invited to your server, use the following commands:
- `/channel subscribe` to add a channel to the bot's notification list.
- `/channel unsubscribe` to remove a channel from the bot's notification list.
- `/reminders set` to set up bundle expiry alerts.
