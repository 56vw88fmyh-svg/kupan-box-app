begin;

create or replace function public.valid_lift_analysis(measurement jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  point jsonb;
  previous_time numeric := -1;
  video_duration numeric;
  reference jsonb := measurement->'calibration';
  pose jsonb := measurement->'pose';
  bars integer;
  samples integer;
  pose_bytes bytea;
  tracked integer := 0;
  frame_offset integer;
  usable_left integer;
  usable_right integer;
  point_offset integer;
begin
  if jsonb_typeof(measurement) is distinct from 'object'
    or octet_length(measurement::text) > 40000
    or jsonb_typeof(measurement->'width') is distinct from 'number'
    or jsonb_typeof(measurement->'height') is distinct from 'number'
    or jsonb_typeof(measurement->'duration') is distinct from 'number'
    or jsonb_typeof(measurement->'points') is distinct from 'array'
  then return false; end if;

  video_duration := (measurement->>'duration')::numeric;
  bars := jsonb_array_length(measurement->'points');
  if video_duration <= 0 or video_duration > 30
    or (measurement->>'width')::numeric not between 1 and 8192
    or (measurement->>'height')::numeric not between 1 and 8192
    or bars > 300
  then return false; end if;

  if pose is not null and pose <> 'null'::jsonb then
    if jsonb_typeof(pose) is distinct from 'object'
      or (pose->'version') is distinct from '1'::jsonb
      or (pose->'fps') is distinct from '10'::jsonb
      or jsonb_typeof(pose->'samples') is distinct from 'number'
      or jsonb_typeof(pose->'data') is distinct from 'string'
      or (pose->>'samples') !~ '^[0-9]{1,3}$'
    then return false; end if;
    samples := (pose->>'samples')::integer;
    -- Twenty-one point pairs per frame, ten frames per video second.
    if samples not between 3 and 300 or (samples - 1)::numeric / 10 > video_duration + 0.001
      or length(pose->>'data') <> samples * 56
      or (pose->>'data') !~ '^[A-Za-z0-9+/]+$'
    then return false; end if;
    pose_bytes := decode(pose->>'data','base64');
    if octet_length(pose_bytes) <> samples * 42 then return false; end if;

    for i in 0..samples - 1 loop
      frame_offset := i * 42;
      usable_left := 0;
      usable_right := 0;
      for landmark in 0..8 loop
        point_offset := frame_offset + (array[2,6,10,14,18,22,26,30,38])[landmark + 1];
        if greatest(get_byte(pose_bytes,point_offset),get_byte(pose_bytes,point_offset + 1)) < 255 then
          usable_left := usable_left + 1;
        end if;
        point_offset := point_offset + 2;
        if greatest(get_byte(pose_bytes,point_offset),get_byte(pose_bytes,point_offset + 1)) < 255 then
          usable_right := usable_right + 1;
        end if;
      end loop;
      if (usable_left >= 6 and greatest(get_byte(pose_bytes,frame_offset + 6),get_byte(pose_bytes,frame_offset + 7),
                                       get_byte(pose_bytes,frame_offset + 22),get_byte(pose_bytes,frame_offset + 23)) < 255)
        or (usable_right >= 6 and greatest(get_byte(pose_bytes,frame_offset + 8),get_byte(pose_bytes,frame_offset + 9),
                                         get_byte(pose_bytes,frame_offset + 24),get_byte(pose_bytes,frame_offset + 25)) < 255)
      then tracked := tracked + 1;
      end if;
    end loop;
    if tracked < 3 or tracked * 5 < samples then return false; end if;
  elsif bars < 3 then
    return false;
  end if;

  for point in select value from jsonb_array_elements(measurement->'points') loop
    if jsonb_typeof(point->'x') is distinct from 'number'
      or jsonb_typeof(point->'y') is distinct from 'number'
      or jsonb_typeof(point->'t') is distinct from 'number'
    then return false; end if;
    if (point->>'x')::numeric not between 0 and 1 or (point->>'y')::numeric not between 0 and 1
      or (point->>'t')::numeric < 0 or (point->>'t')::numeric > video_duration + 0.001
      or (point->>'t')::numeric <= previous_time
    then return false; end if;
    previous_time := (point->>'t')::numeric;
  end loop;

  if reference is null or reference = 'null'::jsonb then return true; end if;
  if jsonb_typeof(reference->'cm') is distinct from 'number'
    or jsonb_typeof(reference->'points') is distinct from 'array'
  then return false; end if;
  if (reference->>'cm')::numeric not between 1 and 500 or jsonb_array_length(reference->'points') <> 2
  then return false; end if;

  for point in select value from jsonb_array_elements(reference->'points') loop
    if jsonb_typeof(point->'x') is distinct from 'number' or jsonb_typeof(point->'y') is distinct from 'number'
    then return false; end if;
    if (point->>'x')::numeric not between 0 and 1 or (point->>'y')::numeric not between 0 and 1
    then return false; end if;
  end loop;
  return true;
end
$$;

revoke all on function public.valid_lift_analysis(jsonb) from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;
