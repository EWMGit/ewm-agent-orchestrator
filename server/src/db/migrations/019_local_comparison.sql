CREATE TABLE sales_model_tests (
 suite text NOT NULL,
 model text NOT NULL,
 sample integer NOT NULL,
 points integer NOT NULL,
 total integer NOT NULL,
 extra integer NOT NULL,
 elapsed_ms integer NOT NULL,
 failed boolean NOT NULL,
 checked timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (suite,model,sample)
);
