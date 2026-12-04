\getenv app_password EVENTHUB_DB_PASSWORD
CREATE ROLE eventhub LOGIN PASSWORD :'app_password';
ALTER DATABASE eventhub OWNER TO eventhub;
