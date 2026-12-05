{{ config(materialized='view') }}

/*
    Silver: product catalogue with corrected legacy typo aliases, non-null
    Portuguese category, and English translation from the category_translation
    seed. Physical dimensions of zero mean "not informed".
*/

with source as (

    select *
    from {{ source('bronze', 'raw_products') }}

),

translations as (

    select
        lowerUTF8(trim(product_category_name))          as product_category_name,
        lowerUTF8(trim(product_category_name_english))  as product_category_name_english
    from {{ ref('category_translation') }}

),

cleaned as (

    select
        trim(product_id)                                                        as product_id,
        coalesce(nullIf(lowerUTF8(trim(product_category_name)), ''), 'unknown') as product_category_name,
        product_name_lenght                                                     as product_name_length,
        product_description_lenght                                              as product_description_length,
        product_photos_qty                                                      as product_photos_qty,
        coalesce(product_weight_g, 0)                                           as product_weight_g,
        coalesce(product_length_cm, 0)                                          as product_length_cm,
        coalesce(product_height_cm, 0)                                          as product_height_cm,
        coalesce(product_width_cm, 0)                                           as product_width_cm
    from source
    where notEmpty(trim(product_id))

),

deduplicated as (

    select *
    from cleaned
    order by product_id
    limit 1 by product_id

)

select
    d.product_id                                                    as product_id,
    d.product_category_name                                         as product_category_name,
    coalesce(t.product_category_name_english, d.product_category_name) as product_category_name_english,
    d.product_name_length                                           as product_name_length,
    d.product_description_length                                    as product_description_length,
    d.product_photos_qty                                            as product_photos_qty,
    d.product_weight_g                                              as product_weight_g,
    d.product_length_cm                                             as product_length_cm,
    d.product_height_cm                                             as product_height_cm,
    d.product_width_cm                                              as product_width_cm
from deduplicated as d
left join translations as t on d.product_category_name = t.product_category_name
