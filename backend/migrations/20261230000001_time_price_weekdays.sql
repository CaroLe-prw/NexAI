ALTER TABLE base_model_time_prices
    ADD COLUMN weekdays SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
    ADD CONSTRAINT base_model_time_prices_weekdays_check
        CHECK (cardinality(weekdays) BETWEEN 1 AND 7
               AND weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[]);

COMMENT ON COLUMN base_model_time_prices.weekdays IS '生效星期（ISO：1 = 周一 … 7 = 周日），按请求时刻在目标时区的当天判断；跨零点时段的零点后部分按次日的星期判断';
