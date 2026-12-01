process.env.EMAIL_MODE = "simulated";
process.env.ANTHROPIC_API_KEY = "";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? ""; // set TEST_DATABASE_URL to run the suite against a real Postgres (postgres-js path)
process.env.POSTGRES_URL = "";
process.env.TEST_MODE = "true";
process.env.REMINDER_AFTER_MIN = "30";
process.env.NO_RESPONSE_AFTER_REMINDER_MIN = "30";
process.env.CAMPAIGN_DEADLINE_MIN = "120";
