{{ config(materialized='view') }}

/*
    Silver: order payment transactions with a deterministic composite key and
    non-negative payment values. Enables approval-time bottleneck analysis by
    payment method (for example boleto vs credit_card).
*/

with source as (

    select *
    from {{ source('bronze', 'raw_order_payments') }}

),

cleaned as (

    select
        trim(order_id)                                              as order_id,
        toUInt16(payment_sequential)                                as payment_sequential,
        concat(trim(order_id), '-', toString(payment_sequential))   as order_payment_sk,
        coalesce(nullIf(lowerUTF8(trim(payment_type)), ''), 'unknown') as payment_type,
        coalesce(payment_installments, 0)                           as payment_installments,
        coalesce(payment_value, 0)                                  as payment_value
    from source
    where
        notEmpty(trim(order_id))
        and coalesce(payment_value, 0) >= 0

)

select *
from cleaned
order by payment_sequential
limit 1 by order_payment_sk
