-- Model list (no customer data – the move history lives only in the database, never in this public repository).
insert into public.models (code, grp, active, sort, btu, indoor, outdoor, set_code, part_of, part) values
('CF25','CF (2023–now)',true,1,9000,'CF25LR02G','AS25LR02W','AST-09UW4RYRCF04B',null,null),
('CF35','CF (2023–now)',true,2,12000,'CF35LR03G','AS35LR03W','AST-12UW4RLRCF03',null,null),
('CF50','CF (2023–now)',true,3,18000,'CF50XS1GG','AS50XS1GW','AST-18UW4RXSCF01G',null,null),
('CF70','CF (2023–now)',true,4,24000,'CF70BT2BG','AS70BT2BW','AST-24UW4RBTCF02B',null,null),
('CA25','Hisense CA (2021–2023)',false,7,null,null,null,null,null,null),
('CA35','Hisense CA (2021–2023)',false,8,null,null,null,null,null,null),
('CA50','Hisense CA (2021–2023)',false,9,null,null,null,null,null,null),
('CA70','Hisense CA (2021–2023)',false,10,null,null,null,null,null,null),
('AS-09','Kelon (2021–2022)',false,11,null,null,null,null,null,null),
('AS-12','Kelon (2021–2022)',false,12,null,null,null,null,null,null),
('AST-18','Kelon (2021–2022)',false,13,null,null,null,null,null,null),
('AST-24','Kelon (2021–2022)',false,14,null,null,null,null,null,null),
('CS-25','CS (2018–2021)',false,15,null,null,null,null,null,null),
('CS-35','CS (2018–2021)',false,16,null,null,null,null,null,null),
('CS-50','CS (2018–2021)',false,17,null,null,null,null,null,null),
('CS-51','CS (2018–2021)',false,18,null,null,null,null,null,null),
('CS-61','CS (2018–2021)',false,19,null,null,null,null,null,null),
('CS-70','CS (2018–2021)',false,20,null,null,null,null,null,null);
insert into public.models (code, grp, active, sort, btu, indoor, outdoor, set_code, part_of, part) values
('OUT-CF70BT2B','CF (2023–now)',true,5,24000,null,'AS70BT2BW',null,'CF70','out'),
('IN-CF70BT2BG','CF (2023–now)',true,6,24000,'CF70BT2BG',null,null,'CF70','in');
insert into public.eans (ean, model, part, code) values ('6926597761718','CF35','out','AS35LR03W');
