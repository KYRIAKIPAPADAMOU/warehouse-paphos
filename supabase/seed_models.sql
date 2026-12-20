-- Model list (no customer data – the move history lives only in the database, never in this public repository).
insert into public.models (code, grp, active, sort, btu, indoor, outdoor, set_code, part_of, part) values
('CF25','Hisense CF',true,1,9000,'CF25LR02G','AS25LR02W','AST-09UW4RYRCF04B',null,null),
('CF35','Hisense CF',true,2,12000,'CF35LR03G','AS35LR03W','AST-12UW4RLRCF03',null,null),
('CF50','Hisense CF',true,3,18000,'CF50XS1GG','AS50XS1GW','AST-18UW4RXSCF01G',null,null),
('CF70','Hisense CF',true,4,24000,'CF70BT2BG','AS70BT2BW','AST-24UW4RBTCF02B',null,null),
('CA25','Hisense CA',false,7,null,null,null,null,null,null),
('CA35','Hisense CA',false,8,null,null,null,null,null,null),
('CA50','Hisense CA',false,9,null,null,null,null,null,null),
('CA70','Hisense CA',false,10,null,null,null,null,null,null),
('AS-09','Kelon',false,11,null,null,null,null,null,null),
('AS-12','Kelon',false,12,null,null,null,null,null,null),
('AST-18','Kelon',false,13,null,null,null,null,null,null),
('AST-24','Kelon',false,14,null,null,null,null,null,null),
('CS-25','Chigo CS',false,15,null,null,null,null,null,null),
('CS-35','Chigo CS',false,16,null,null,null,null,null,null),
('CS-50','Chigo CS',false,17,null,null,null,null,null,null),
('CS-51','Chigo CS',false,18,null,null,null,null,null,null),
('CS-61','Chigo CS',false,19,null,null,null,null,null,null),
('CS-70','Chigo CS',false,20,null,null,null,null,null,null);
insert into public.models (code, grp, active, sort, btu, indoor, outdoor, set_code, part_of, part) values
('OUT-CF70BT2B','Hisense CF',true,5,24000,null,'AS70BT2BW',null,'CF70','out'),
('IN-CF70BT2BG','Hisense CF',true,6,24000,'CF70BT2BG',null,null,'CF70','in');
insert into public.eans (ean, model, part, code) values ('6926597761718','CF35','out','AS35LR03W');
