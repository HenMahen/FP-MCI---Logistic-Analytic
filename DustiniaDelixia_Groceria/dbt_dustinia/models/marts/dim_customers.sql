{{ config(
    materialized='table',
    engine='MergeTree()',
    order_by='customer_unique_id'
) }}

/*
    Gold dimension: one row per unique customer (customer_unique_id) with
    most-recent delivery location, lifetime purchase history, and repeat
    frequency segment.

    In the Olist schema, customer_id is generated per order; aggregating on
    customer_unique_id is required to measure repeat buyers and lifetime days.
*/

with customer_metrics as (

    select
        customer_unique_id,
        argMax(customer_city, order_purchase_timestamp)             as customer_city,
        argMax(customer_state, order_purchase_timestamp)            as customer_state,
        argMax(customer_zip_code_prefix, order_purchase_timestamp)  as customer_zip_code_prefix,
        argMax(customer_lat, order_purchase_timestamp)              as customer_lat,
        argMax(customer_lng, order_purchase_timestamp)              as customer_lng,
        count()                                                     as total_orders,
        countIf(is_delayed = 1)                                     as delayed_orders,
        round(countIf(is_delayed = 1) * 100.0 / count(), 2)         as delay_rate_pct,
        round(avg(actual_delivery_days), 2)                         as avg_delivery_days,
        round(avg(review_score), 2)                                 as avg_review_score,
        round(sum(total_order_value), 2)                            as total_spend,
        min(order_purchase_timestamp)                               as first_order_at,
        max(order_purchase_timestamp)                               as last_order_at
    from {{ ref('fct_operational_delivery') }}
    group by customer_unique_id

)

select
    customer_unique_id,
    coalesce(nullIf(customer_city, ''), 'unknown')      as customer_city,
    coalesce(nullIf(customer_state, ''), 'unknown')     as customer_state,
    coalesce(customer_zip_code_prefix, '')              as customer_zip_code_prefix,
    customer_lat,
    customer_lng,

    total_orders,
    delayed_orders,
    delay_rate_pct,
    avg_delivery_days,
    avg_review_score,
    total_spend,
    first_order_at,
    last_order_at,
    dateDiff('day', first_order_at, last_order_at)      as customer_lifetime_days,

    multiIf(
        total_orders >= 5, 'high_frequency',
        total_orders >= 2, 'repeat',
        'one_time'
    )                                                   as customer_segment
from customer_metrics
