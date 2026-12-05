SELECT count(*) AS collision_groups, coalesce(sum(accounts_count), 0) AS affected_accounts
FROM (
    SELECT count(*) AS accounts_count
    FROM accounts
    WHERE verified_at IS NOT NULL
    GROUP BY lower(email)
    HAVING count(*) > 1
) AS collisions;
