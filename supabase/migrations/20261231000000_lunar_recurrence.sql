-- CAL-14. The month and day are part of the recurrence rule, including a
-- requested day 30 that fell on day 29 in the first year. No event is rewritten.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- Same rows as src/entities/event/lib/lunar-years.constants.ts.
-- Lunar New Year, then month lengths (negative means an intercalary month).
-- Through 2050-12: korean-lunar-calendar 0.4.0 (MIT). Later: ICU Dangi estimates.
/*! korean-lunar-calendar 0.4.0 — https://github.com/usingsky/korean_lunar_calendar_js
 * MIT License
 *
 * Copyright (c) 2022 Jinil Lee
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
create function private.is_lunar_occurrence(rule text, occurrence date)
returns boolean language plpgsql immutable strict set search_path = '' as $$
declare
  years constant text[] := array[
    '1899-02-10 30 29 30 29 30 29 30 30 29 30 29 30',
    '1900-01-31 29 30 29 29 30 29 30 30 -29 30 30 29 30',
    '1901-02-19 29 30 29 29 30 29 30 29 30 30 30 29',
    '1902-02-08 30 29 30 29 29 30 29 30 29 30 30 30',
    '1903-01-29 29 30 29 30 29 -29 30 29 29 30 30 29 30',
    '1904-02-16 30 30 29 30 29 29 30 29 29 30 30 29',
    '1905-02-04 30 30 29 30 30 29 29 30 29 30 29 30',
    '1906-01-25 29 30 30 29 -30 29 30 29 30 29 30 29 30',
    '1907-02-13 29 30 29 30 29 30 30 29 30 29 30 29',
    '1908-02-02 30 29 29 30 30 29 30 29 30 30 29 30',
    '1909-01-22 29 30 -29 29 30 29 30 29 30 30 30 29 30',
    '1910-02-10 29 30 29 29 30 29 30 29 30 30 30 29',
    '1911-01-30 30 29 30 29 29 30 -29 29 30 30 29 30 30',
    '1912-02-18 30 29 30 29 29 30 29 29 30 30 29 30',
    '1913-02-06 30 30 29 30 29 29 30 29 29 30 29 30',
    '1914-01-26 30 30 29 30 30 -29 29 30 29 30 29 29 30',
    '1915-02-14 30 29 30 30 29 30 29 30 29 30 29 30',
    '1916-02-04 29 30 29 30 29 30 30 29 30 29 30 29',
    '1917-01-23 30 29 -29 30 29 30 30 29 30 30 29 30 29',
    '1918-02-11 30 29 29 30 29 30 29 30 30 30 29 30',
    '1919-02-01 29 30 29 29 30 29 30 -29 30 30 29 30 30',
    '1920-02-20 29 30 29 29 30 29 29 30 30 29 30 30',
    '1921-02-08 30 29 30 29 29 30 29 29 30 29 30 30',
    '1922-01-28 30 29 30 30 29 -29 30 29 29 30 29 30 30',
    '1923-02-16 29 30 30 29 30 29 30 29 30 29 29 30',
    '1924-02-05 30 29 30 29 30 30 29 30 29 30 29 29',
    '1925-01-24 30 29 30 30 -29 30 29 30 30 29 30 29 30',
    '1926-02-13 29 29 30 29 30 29 30 30 29 30 30 29',
    '1927-02-02 30 29 29 30 29 30 29 30 30 29 30 30',
    '1928-01-23 29 30 -29 29 30 29 29 30 30 29 30 30 30',
    '1929-02-10 29 30 29 29 30 29 29 30 29 30 30 30',
    '1930-01-30 29 30 30 29 29 30 -29 29 30 29 30 30 29',
    '1931-02-17 30 30 30 29 29 30 29 29 30 29 30 29',
    '1932-02-06 30 30 30 29 30 29 30 29 29 30 29 30',
    '1933-01-26 29 30 30 29 30 -30 29 30 29 30 29 29 30',
    '1934-02-14 29 30 29 30 30 29 30 30 29 30 29 30',
    '1935-02-04 29 29 30 29 30 29 30 30 29 30 30 29',
    '1936-01-24 30 29 29 -30 29 30 29 30 29 30 30 30 29',
    '1937-02-11 30 29 29 30 29 29 30 29 30 30 30 29',
    '1938-01-31 30 30 29 29 30 29 29 -30 29 30 30 29 30',
    '1939-02-19 30 30 29 29 30 29 29 30 29 30 29 30',
    '1940-02-08 30 30 29 30 29 30 29 29 30 29 30 29',
    '1941-01-27 30 30 29 30 30 29 -30 29 29 30 29 30 29',
    '1942-02-15 30 29 30 30 29 30 30 29 30 29 29 30',
    '1943-02-05 29 30 29 30 29 30 30 29 30 30 29 30',
    '1944-01-26 29 29 30 29 -30 29 30 29 30 30 29 30 30',
    '1945-02-13 29 29 30 29 29 30 29 30 30 30 29 30',
    '1946-02-02 30 29 29 30 29 29 30 29 30 30 29 30',
    '1947-01-22 30 30 -29 29 30 29 29 30 29 30 29 30 30',
    '1948-02-10 30 29 30 29 30 29 29 30 29 30 29 30',
    '1949-01-29 30 30 29 30 29 30 29 -29 30 29 30 29 30',
    '1950-02-17 30 29 30 30 29 30 29 29 30 29 30 29',
    '1951-02-06 30 29 30 30 29 30 29 30 29 30 29 30',
    '1952-01-27 29 30 29 30 29 -30 30 29 30 29 30 29 30',
    '1953-02-14 29 30 29 29 30 30 29 30 30 29 30 30',
    '1954-02-04 29 29 30 29 29 30 29 30 30 29 30 30',
    '1955-01-24 30 29 29 -30 29 29 30 29 30 29 30 30 30',
    '1956-02-12 29 30 29 30 29 29 30 29 30 29 30 30',
    '1957-01-31 30 29 30 29 30 29 29 30 -29 30 29 30 30',
    '1958-02-19 29 30 30 29 30 29 29 30 29 30 29 30',
    '1959-02-08 29 30 30 29 30 29 30 29 30 29 30 29',
    '1960-01-28 30 29 30 29 30 30 -29 30 29 30 29 30 29',
    '1961-02-15 30 29 30 29 30 29 30 30 29 30 29 30',
    '1962-02-05 29 30 29 29 30 29 30 30 29 30 30 29',
    '1963-01-25 30 29 30 29 -29 30 29 30 29 30 30 30 29',
    '1964-02-13 30 29 30 29 29 30 29 30 29 30 30 30',
    '1965-02-02 29 30 29 30 29 29 30 29 29 30 30 30',
    '1966-01-22 29 30 30 -29 30 29 29 30 29 29 30 30 29',
    '1967-02-09 30 30 29 30 30 29 29 30 29 30 29 30',
    '1968-01-30 29 30 30 29 30 29 30 -29 30 29 30 29 30',
    '1969-02-17 29 30 29 30 29 30 30 29 30 29 30 29',
    '1970-02-06 30 29 29 30 30 29 30 29 30 30 29 30',
    '1971-01-27 29 30 29 29 30 -29 30 29 30 30 30 29 30',
    '1972-02-15 29 30 29 29 30 29 30 29 30 30 30 29',
    '1973-02-03 30 29 30 29 29 30 29 29 30 30 30 29',
    '1974-01-23 30 30 29 30 -29 29 30 29 29 30 30 29 30',
    '1975-02-11 30 30 29 30 29 29 30 29 29 30 29 30',
    '1976-01-31 30 30 29 30 29 30 29 30 -29 30 29 29 30',
    '1977-02-18 30 29 30 30 29 30 29 30 29 30 29 29',
    '1978-02-07 30 30 29 30 29 30 30 29 30 29 30 29',
    '1979-01-28 30 29 29 30 29 30 -30 29 30 30 29 30 29',
    '1980-02-16 30 29 29 30 29 30 29 30 30 29 30 30',
    '1981-02-05 29 30 29 29 30 29 29 30 30 29 30 30',
    '1982-01-25 30 29 30 29 -29 30 29 29 30 30 29 30 30',
    '1983-02-13 30 29 30 29 29 30 29 29 30 29 30 30',
    '1984-02-02 30 29 30 30 29 29 30 29 29 30 -29 30 30',
    '1985-02-20 29 30 30 29 30 29 30 29 29 30 29 30',
    '1986-02-09 29 30 30 29 30 30 29 30 29 30 29 29',
    '1987-01-29 30 29 30 30 29 30 -29 30 30 29 30 29 30',
    '1988-02-18 29 29 30 29 30 29 30 30 29 30 30 29',
    '1989-02-06 30 29 29 30 29 30 29 30 30 29 30 30',
    '1990-01-27 29 30 29 29 30 -29 29 30 30 29 30 30 30',
    '1991-02-15 29 30 29 29 30 29 29 30 29 30 30 30',
    '1992-02-04 29 30 30 29 29 30 29 29 30 29 30 30',
    '1993-01-23 29 30 30 -29 30 29 30 29 29 30 29 30 29',
    '1994-02-10 30 30 30 29 30 29 30 29 29 30 29 30',
    '1995-01-31 29 30 30 29 30 30 29 30 -29 30 29 29 30',
    '1996-02-19 29 30 29 30 30 29 30 29 30 30 29 30',
    '1997-02-08 29 29 30 29 30 29 30 30 29 30 30 29',
    '1998-01-28 30 29 29 30 29 -29 30 30 29 30 30 30 29',
    '1999-02-16 30 29 29 30 29 29 30 29 30 30 30 29',
    '2000-02-05 30 30 29 29 30 29 29 30 29 30 30 29',
    '2001-01-24 30 30 30 29 -29 30 29 29 30 29 30 29 30',
    '2002-02-12 30 30 29 30 29 30 29 29 30 29 30 29',
    '2003-02-01 30 30 29 30 30 29 30 29 29 30 29 30',
    '2004-01-22 29 30 -29 30 30 29 30 29 30 29 30 29 30',
    '2005-02-09 29 30 29 30 29 30 30 29 30 30 29 29',
    '2006-01-29 30 29 30 29 30 29 30 -29 30 30 29 30 30',
    '2007-02-18 29 29 30 29 29 30 29 30 30 30 29 30',
    '2008-02-07 30 29 29 30 29 29 30 29 30 30 29 30',
    '2009-01-26 30 30 29 29 30 -29 29 30 29 30 29 30 30',
    '2010-02-14 30 29 30 29 30 29 29 30 29 30 29 30',
    '2011-02-03 30 29 30 30 29 30 29 29 30 29 30 29',
    '2012-01-23 30 29 30 -30 30 29 30 29 29 30 29 30 29',
    '2013-02-10 30 29 30 30 29 30 29 30 29 30 29 30',
    '2014-01-31 29 30 29 30 29 30 29 30 30 -29 30 29 30',
    '2015-02-19 29 30 29 29 30 29 30 30 30 29 30 29',
    '2016-02-08 30 29 30 29 29 30 29 30 30 29 30 30',
    '2017-01-28 29 30 29 30 29 -29 30 29 30 29 30 30 30',
    '2018-02-16 29 30 29 30 29 29 30 29 30 29 30 30',
    '2019-02-05 30 29 30 29 30 29 29 30 29 30 29 30',
    '2020-01-25 30 29 30 30 -29 30 29 29 30 29 30 29 30',
    '2021-02-12 29 30 30 29 30 29 30 29 30 29 30 29',
    '2022-02-01 30 29 30 29 30 30 29 30 29 30 29 30',
    '2023-01-22 29 30 -29 30 29 30 29 30 30 29 30 29 30',
    '2024-02-10 29 30 29 29 30 29 30 30 29 30 30 29',
    '2025-01-29 30 29 30 29 29 30 -29 30 29 30 30 30 29',
    '2026-02-17 30 29 30 29 29 30 29 30 29 30 30 30',
    '2027-02-07 29 30 29 30 29 29 30 29 29 30 30 30',
    '2028-01-27 29 30 30 29 30 -29 29 30 29 29 30 30 29',
    '2029-02-13 30 30 29 30 30 29 29 30 29 29 30 30',
    '2030-02-03 29 30 29 30 30 29 30 29 30 29 30 29',
    '2031-01-23 30 29 30 -29 30 29 30 30 29 30 29 30 29',
    '2032-02-11 30 29 29 30 29 30 30 29 30 30 29 30',
    '2033-01-31 29 30 29 29 30 29 30 29 30 30 30 -29 30',
    '2034-02-19 29 30 29 29 30 29 30 29 30 30 30 29',
    '2035-02-08 30 29 30 29 29 30 29 29 30 30 29 30',
    '2036-01-28 30 30 29 30 29 29 -30 29 29 30 30 29 30',
    '2037-02-15 30 30 29 30 29 29 30 29 29 30 29 30',
    '2038-02-04 30 30 29 30 29 30 29 30 29 29 30 29',
    '2039-01-24 30 30 29 30 30 -29 30 29 30 29 30 29 29',
    '2040-02-12 30 29 30 30 29 30 30 29 30 29 30 29',
    '2041-02-01 30 29 29 30 29 30 30 29 30 30 29 30',
    '2042-01-22 29 30 -29 29 30 29 30 29 30 30 29 30 30',
    '2043-02-10 29 30 29 29 30 29 29 30 30 29 30 30',
    '2044-01-30 30 29 30 29 29 30 29 -29 30 29 30 30 30',
    '2045-02-17 30 29 30 29 29 30 29 29 30 29 30 30',
    '2046-02-06 30 29 30 30 29 29 30 29 29 30 29 30',
    '2047-01-26 30 29 30 30 29 -30 29 30 29 29 30 29 30',
    '2048-02-14 29 30 30 29 30 30 29 30 29 30 29 29',
    '2049-02-02 30 29 30 29 30 30 29 30 30 29 30 29',
    '2050-01-23 30 29 29 -30 29 30 29 30 30 29 30 30 29',
    '2051-02-11 30 29 29 30 29 29 30 30 30 29 30 30',
    '2052-02-01 29 30 29 29 30 29 29 30 -30 29 30 30 30',
    '2053-02-19 29 30 29 29 30 29 29 30 29 30 30 30',
    '2054-02-08 29 30 30 29 29 30 29 29 30 29 30 30',
    '2055-01-28 29 30 30 29 30 29 -30 29 29 30 29 30 29',
    '2056-02-15 30 30 30 29 30 29 30 29 29 30 29 30',
    '2057-02-04 29 30 30 29 30 29 30 30 29 29 30 29',
    '2058-01-24 30 29 30 29 -30 30 29 30 29 30 30 29 29',
    '2059-02-12 30 29 30 29 30 29 30 30 29 30 30 29',
    '2060-02-02 30 29 29 30 29 29 30 30 29 30 30 30',
    '2061-01-22 29 30 29 -29 30 29 29 30 29 30 30 30 29',
    '2062-02-09 30 30 29 29 30 29 29 30 29 30 30 29',
    '2063-01-29 30 30 29 30 29 30 29 -29 30 29 30 29 30',
    '2064-02-17 30 30 29 30 29 30 29 29 30 29 30 29',
    '2065-02-05 30 30 29 30 30 29 30 29 29 30 29 30',
    '2066-01-26 29 30 29 30 30 -29 30 29 30 29 30 29 30',
    '2067-02-14 29 30 29 30 29 30 30 29 30 29 30 29',
    '2068-02-03 30 29 30 29 30 29 30 29 30 30 29 30',
    '2069-01-23 30 29 29 30 -29 29 30 29 30 30 30 29 30',
    '2070-02-11 30 29 29 30 29 29 30 29 30 30 29 30',
    '2071-01-31 30 30 29 29 30 29 29 30 -29 30 29 30 30',
    '2072-02-19 30 29 30 29 30 29 29 30 29 30 29 30',
    '2073-02-07 30 29 30 30 29 30 29 29 30 29 30 29',
    '2074-01-27 30 29 30 30 29 30 -29 30 29 30 29 30 29',
    '2075-02-15 30 29 30 29 30 30 29 30 29 30 29 30',
    '2076-02-05 29 30 29 30 29 30 29 30 30 29 30 29',
    '2077-01-24 30 29 30 29 -29 30 29 30 30 30 29 30 29',
    '2078-02-12 30 29 30 29 29 30 29 30 30 29 30 30',
    '2079-02-02 29 30 29 30 29 29 30 29 30 29 30 30',
    '2080-01-22 30 29 30 -29 30 29 29 30 29 30 29 30 30',
    '2081-02-09 30 29 30 29 30 29 29 30 29 29 30 30',
    '2082-01-29 29 30 30 30 29 30 29 -29 30 29 30 29 30',
    '2083-02-17 29 30 30 29 30 29 30 29 30 29 30 29',
    '2084-02-06 30 29 30 29 30 30 29 30 29 30 29 30',
    '2085-01-26 29 30 29 29 30 -30 29 30 30 29 30 29 30',
    '2086-02-14 29 30 29 29 30 29 30 30 29 30 30 29',
    '2087-02-03 30 29 30 29 29 30 29 30 29 30 30 30',
    '2088-01-24 29 30 29 30 -29 29 30 29 29 30 30 30 30',
    '2089-02-11 29 30 29 30 29 29 30 29 29 30 30 29',
    '2090-01-30 30 30 30 29 30 29 29 30 -29 29 30 30 29',
    '2091-02-18 30 30 29 30 29 30 29 30 29 29 30 30',
    '2092-02-08 29 30 29 30 30 29 30 29 30 29 30 29',
    '2093-01-27 30 29 30 29 30 29 -30 30 29 30 29 30 29',
    '2094-02-15 30 29 29 30 29 30 30 29 30 30 29 30',
    '2095-02-05 29 30 29 29 30 29 30 29 30 30 30 29',
    '2096-01-25 30 29 30 29 -29 30 29 30 29 30 30 30 29',
    '2097-02-12 30 29 30 29 29 30 29 29 30 30 29 30',
    '2098-02-01 30 30 29 30 29 29 30 29 29 30 30 29',
    '2099-01-21 30 30 30 -29 30 29 29 30 29 29 30 29 30',
    '2100-02-09 30 30 29 30 29 30 29 30 29 29 30 29'
  ];
  idx integer;
  parts text[];
  first_day date;
  days integer;
  month_no integer := 0;
begin
  if occurrence not between date '1900-01-01' and date '2100-12-31'
    or rule !~ '^lunar_yearly:(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|30)$' then return false; end if;
  idx := extract(year from occurrence)::integer - 1899 + 1;
  if occurrence < split_part(years[idx], ' ', 1)::date then idx := idx - 1; end if;
  parts := string_to_array(years[idx], ' ');
  first_day := parts[1]::date;
  for i in 2..cardinality(parts) loop
    days := parts[i]::integer;
    if days > 0 then
      month_no := month_no + 1;
      if month_no = substring(rule from 14 for 2)::integer then
        return occurrence = first_day + least(right(rule, 2)::integer, days) - 1;
      end if;
    end if;
    first_day := first_day + abs(days);
  end loop;
  return false;
end;
$$;
revoke all on function private.is_lunar_occurrence(text, date) from public, anon, authenticated;

alter table public.events drop constraint events_recurrence_check;
alter table public.events add constraint events_recurrence_check
  check (recurrence in ('daily','weekly','monthly','yearly')
    or recurrence ~ '^lunar_yearly:(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|30)$');

create or replace function private.is_event_occurrence(target public.events, occurrence date)
returns boolean language sql immutable set search_path = '' as $$
  select occurrence >= target.start_date and
    (target.recurrence_until is null or occurrence <= target.recurrence_until) and
    case target.recurrence
      when 'daily' then true
      when 'weekly' then (occurrence - target.start_date) % 7 = 0
      when 'monthly' then extract(day from occurrence) = extract(day from target.start_date)
      when 'yearly' then to_char(occurrence, 'MM-DD') = to_char(target.start_date, 'MM-DD')
      else coalesce(private.is_lunar_occurrence(target.recurrence, occurrence), false) end;
$$;

-- Keep the deployed save_event implementation, grants, confirmation and
-- notification paths intact. Abort on an unknown function body.
do $migration$
declare
  fragment record;
  definition text;
begin
  for fragment in select * from (values
    ('public.save_event(uuid,text,text,text,uuid,text,date,date,time,time,boolean,text,text,text,integer,text,date,text)'::regprocedure,
     $old$event_recurrence not in ('daily','weekly','monthly','yearly')$old$,
     $new$(event_recurrence not in ('daily','weekly','monthly','yearly')
      and not (event_recurrence ~ '^lunar_yearly:(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|30)$'
        and ((event_id is not null and occurrence_date is not null and edit_scope is not distinct from 'single')
          or private.is_lunar_occurrence(event_recurrence, event_start_date) is true)))$new$),
    ('mcp_oauth_private.change_event(text,uuid,jsonb,uuid,boolean)'::regprocedure,
     $old$target.recurrence not in ('daily','weekly','monthly','yearly')$old$,
     $new$(target.recurrence not in ('daily','weekly','monthly','yearly') and target.recurrence !~ '^lunar_yearly:(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|30)$')$new$),
    ('mcp_oauth_private.change_event(text,uuid,jsonb,uuid,boolean)'::regprocedure,
     $old$if target.start_date < date '0001-01-01'$old$,
     $new$if (target.recurrence like 'lunar_yearly:%' and edit_scope is distinct from 'single'
      and private.is_lunar_occurrence(target.recurrence, target.start_date) is not true)
    or target.start_date < date '0001-01-01'$new$)
  ) as patches(target, old_text, new_text) loop
    definition := pg_get_functiondef(fragment.target);
    if cardinality(string_to_array(definition, fragment.old_text)) <> 2 then
      raise exception 'Unexpected definition for %', fragment.target;
    end if;
    execute replace(definition, fragment.old_text, fragment.new_text);
  end loop;
end;
$migration$;

commit;
